#!/usr/bin/env python3
"""Poppit browser helper: drives Google Chrome in the agent sandbox over the Chrome DevTools
Protocol (CDP). Uploaded into each campaign sandbox and run by the agents' `browser` tool:

    python3 poppit_browser.py '{"action": "open", "tab": "research-abc", "url": "https://..."}'

Each agent works in its own tab (`tab` is a stable key), so several agents can browse at once in
the same Chrome profile (logins carry over). Actions find elements by visible text, label or CSS
selector rather than screen coordinates, and every result reports the URL, title, and problems
(page not found, login wall, captcha) so the model can correct itself.

Only the Python standard library is used, so nothing has to be installed in the sandbox.
Output: one JSON object on stdout.
"""

import base64
import contextlib
import fcntl
import json
import os
import socket
import ssl
import struct
import sys
import time
import urllib.parse
import urllib.request

PORT = int(os.environ.get("POPPIT_CDP_PORT", "9222"))
HOST = "127.0.0.1"
TABS_FILE = os.environ.get("POPPIT_TABS_FILE", "/tmp/poppit-tabs.json")
TEXT_LIMIT = 6000
LOAD_TIMEOUT = 25.0


# ---------- minimal WebSocket client (RFC 6455, client side) ----------

class WebSocket:
    def __init__(self, url, timeout=30.0):
        parsed = urllib.parse.urlparse(url)
        port = parsed.port or (443 if parsed.scheme == "wss" else 80)
        sock = socket.create_connection((parsed.hostname, port), timeout=timeout)
        if parsed.scheme == "wss":
            sock = ssl.create_default_context().wrap_socket(sock, server_hostname=parsed.hostname)
        key = base64.b64encode(os.urandom(16)).decode()
        path = parsed.path + (("?" + parsed.query) if parsed.query else "")
        request = (
            f"GET {path} HTTP/1.1\r\nHost: {parsed.hostname}:{port}\r\nUpgrade: websocket\r\n"
            f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n"
        )
        sock.sendall(request.encode())
        response = b""
        while b"\r\n\r\n" not in response:
            chunk = sock.recv(4096)
            if not chunk:
                raise ConnectionError("WebSocket handshake failed")
            response += chunk
        if b" 101 " not in response.split(b"\r\n", 1)[0]:
            raise ConnectionError("WebSocket handshake refused: " + response.split(b"\r\n", 1)[0].decode(errors="replace"))
        self.sock = sock
        self.buffer = response.split(b"\r\n\r\n", 1)[1]

    def _recv_exact(self, n):
        while len(self.buffer) < n:
            chunk = self.sock.recv(max(65536, n - len(self.buffer)))
            if not chunk:
                raise ConnectionError("WebSocket closed")
            self.buffer += chunk
        data, self.buffer = self.buffer[:n], self.buffer[n:]
        return data

    def send(self, text):
        payload = text.encode()
        header = bytearray([0x81])
        length = len(payload)
        if length < 126:
            header.append(0x80 | length)
        elif length < 65536:
            header.append(0x80 | 126)
            header += struct.pack(">H", length)
        else:
            header.append(0x80 | 127)
            header += struct.pack(">Q", length)
        mask = os.urandom(4)
        header += mask
        self.sock.sendall(bytes(header) + bytes(b ^ mask[i % 4] for i, b in enumerate(payload)))

    def recv(self):
        message = b""
        while True:
            b1, b2 = self._recv_exact(2)
            opcode = b1 & 0x0F
            length = b2 & 0x7F
            if length == 126:
                length = struct.unpack(">H", self._recv_exact(2))[0]
            elif length == 127:
                length = struct.unpack(">Q", self._recv_exact(8))[0]
            if b2 & 0x80:
                self._recv_exact(4)  # servers don't mask, but be safe
            payload = self._recv_exact(length)
            if opcode == 0x8:
                raise ConnectionError("WebSocket closed by browser")
            if opcode == 0x9:  # ping
                continue
            message += payload
            if b1 & 0x80:
                return message.decode(errors="replace")

    def close(self):
        try:
            self.sock.close()
        except OSError:
            pass


class Page:
    """A CDP session on one tab."""

    def __init__(self, ws_url):
        self.ws = WebSocket(ws_url)
        self.next_id = 0

    def call(self, method, params=None, timeout=30.0):
        self.next_id += 1
        my_id = self.next_id
        self.ws.send(json.dumps({"id": my_id, "method": method, "params": params or {}}))
        deadline = time.time() + timeout
        while time.time() < deadline:
            message = json.loads(self.ws.recv())
            if message.get("id") == my_id:
                if "error" in message:
                    raise RuntimeError(f"{method}: {message['error'].get('message')}")
                return message.get("result", {})
        raise TimeoutError(f"{method} timed out")

    def js(self, expression, timeout=30.0):
        result = self.call("Runtime.evaluate", {"expression": expression, "returnByValue": True, "awaitPromise": True}, timeout)
        if result.get("exceptionDetails"):
            detail = result["exceptionDetails"]
            raise RuntimeError("Page script failed: " + str(detail.get("exception", {}).get("description") or detail.get("text")))
        return result.get("result", {}).get("value")


# ---------- tabs ----------

def http(path, method="GET"):
    req = urllib.request.Request(f"http://{HOST}:{PORT}{path}", method=method)
    with urllib.request.urlopen(req, timeout=10) as res:
        body = res.read().decode()
    return json.loads(body) if body.strip().startswith(("{", "[")) else body


def load_tabs():
    try:
        with open(TABS_FILE) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def save_tabs(tabs):
    # Write a temp file and swap it in, so a reader never sees a half-written file.
    tmp = f"{TABS_FILE}.{os.getpid()}.tmp"
    with open(tmp, "w") as f:
        json.dump(tabs, f)
    os.replace(tmp, TABS_FILE)


@contextlib.contextmanager
def tabs_lock():
    """Agents run this helper in parallel: changes to the tab map happen one at a time, or two
    agents opening their first tab together could each overwrite the other's entry."""
    with open(TABS_FILE + ".lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lock, fcntl.LOCK_UN)


def get_tab(key, create=True):
    """The agent's tab, created on first use. Returns the CDP target."""
    with tabs_lock():
        targets = {t["id"]: t for t in http("/json/list") if t.get("type") == "page"}
        tabs = load_tabs()
        target_id = tabs.get(key)
        if target_id in targets:
            return targets[target_id]
        if not create:
            return None
        target = http("/json/new?about:blank", method="PUT")
        tabs[key] = target["id"]
        save_tabs(tabs)
        return target


# ---------- page inspection ----------

PAGE_INFO_JS = r"""
(() => {
  const text = (document.body ? document.body.innerText : '') || '';
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const password = [...document.querySelectorAll('input[type=password]')].some(visible);
  const lower = (text.slice(0, 4000) + ' ' + document.title).toLowerCase();
  const nav = performance.getEntriesByType('navigation')[0];
  return {
    url: location.href,
    title: document.title,
    status: nav && nav.responseStatus ? nav.responseStatus : null,
    password_field: password,
    not_found: /page not found|page isn['’]t available|this page could not be found|404 not found|doesn['’]t exist|no longer available|sorry, this page/.test(lower),
    captcha: /captcha|verify you are human|are you a robot|unusual traffic|bots use|complete the following challenge|confirm (that )?you are (a )?human|press and hold/.test(lower),
    blocked: /access denied|forbidden|too many requests|rate limit/.test(lower),
    text_length: text.length,
  };
})()
"""


def page_info(page):
    info = page.js(PAGE_INFO_JS) or {}
    url = info.get("url", "")
    problems = []
    if url.startswith("chrome-error://") or (info.get("status") or 0) >= 400 or info.get("not_found"):
        problems.append("page_not_found_or_error: the page didn't load correctly. Check the URL (spelling, handle, path), or search for the right page, then try again.")
    if info.get("captcha"):
        problems.append("captcha: a human check is shown. Call request_user_action (kind captcha) so the user can solve it.")
    if info.get("blocked"):
        problems.append("blocked: the site refused access or rate-limited. Wait, try another source, or ask the user.")
    login_url = any(p in url.lower() for p in ("/login", "/signin", "/sign-in", "/accounts/login", "/auth", "checkpoint"))
    login = bool(info.get("password_field")) or login_url
    if login:
        problems.append("login_required: this page needs the user to log in. Call request_user_action (kind login) with this URL; never type passwords yourself.")
    return {"url": url, "title": info.get("title"), "http_status": info.get("status"), "login_required": login, "problems": problems}


def wait_loaded(page, timeout=LOAD_TIMEOUT):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            if page.js("document.readyState") == "complete":
                break
        except RuntimeError:
            pass
        time.sleep(0.4)
    time.sleep(1.2)  # let client-side apps render


def read_text(page, offset=0):
    text = page.js("(document.body ? document.body.innerText : '')") or ""
    text = "\n".join(line.strip() for line in text.splitlines() if line.strip())
    chunk = text[offset : offset + TEXT_LIMIT]
    links = page.js(
        r"""[...document.querySelectorAll('a[href]')].filter(a => (a.innerText || a.getAttribute('aria-label') || '').trim())
          .slice(0, 60).map(a => ({ text: (a.innerText || a.getAttribute('aria-label')).trim().slice(0, 80), href: a.href }))"""
    ) or []
    fields = page.js(
        r"""[...document.querySelectorAll('input:not([type=hidden]), textarea, select, [contenteditable=true]')].slice(0, 25).map(el => ({
            tag: el.tagName.toLowerCase(), type: el.type || null, name: el.name || null,
            label: (el.labels && el.labels[0] && el.labels[0].innerText) || el.getAttribute('aria-label') || el.placeholder || null }))"""
    ) or []
    return {
        "text": chunk,
        "text_offset": offset,
        "text_total": len(text),
        "more_text": offset + TEXT_LIMIT < len(text),
        "links": links,
        "fields": fields,
    }


FIND_JS = r"""
((query, selector) => {
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  if (selector) { const el = document.querySelector(selector); return el && visible(el) ? el : null; }
  const q = query.trim().toLowerCase();
  const candidates = [...document.querySelectorAll('a, button, [role=button], [role=link], [role=tab], [role=menuitem], input[type=submit], input[type=button], label, summary, [onclick]')].filter(visible);
  const label = (el) => (el.innerText || el.value || el.getAttribute('aria-label') || el.title || '').trim().toLowerCase();
  return candidates.find(el => label(el) === q) || candidates.find(el => label(el).startsWith(q)) || candidates.find(el => label(el).includes(q)) || null;
})
"""

FIELD_JS = r"""
((query, selector) => {
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  if (selector) return document.querySelector(selector);
  const q = (query || '').trim().toLowerCase();
  const fields = [...document.querySelectorAll('input:not([type=hidden]):not([type=password]), textarea, [contenteditable=true]')].filter(visible);
  if (!q) return fields[0] || null;
  const text = (el) => [(el.labels && el.labels[0] && el.labels[0].innerText) || '', el.getAttribute('aria-label') || '', el.placeholder || '', el.name || ''].join(' ').toLowerCase();
  return fields.find(el => text(el).includes(q)) || null;
})
"""


def element_call(page, finder, query, selector, body):
    """Runs `body` (JS using `el`) on the element found by `finder`. Returns its value or None if not found."""
    expression = f"(() => {{ const el = {finder}({json.dumps(query or '')}, {json.dumps(selector)}); if (!el) return null; el.scrollIntoView({{block: 'center'}}); {body} }})()"
    return page.js(expression)


# ---------- actions ----------

def run(cmd):
    action = cmd.get("action")
    key = cmd.get("tab") or "default"

    if action == "status":
        version = http("/json/version")
        return {"ok": True, "browser": version.get("Browser"), "tabs": len(load_tabs())}

    if action == "focus":
        target = get_tab(key, create=False)
        if target:
            http(f"/json/activate/{target['id']}")
        return {"ok": bool(target)}

    if action == "close":
        target = get_tab(key, create=False)
        if target:
            http(f"/json/close/{target['id']}")
        with tabs_lock():
            tabs = load_tabs()
            tabs.pop(key, None)
            save_tabs(tabs)
        return {"ok": True}

    target = get_tab(key)
    if cmd.get("focus", True):
        try:
            http(f"/json/activate/{target['id']}")  # bring it to front for the live view
        except Exception:
            pass
    page = Page(target["webSocketDebuggerUrl"])
    try:
        if action == "open":
            url = (cmd.get("url") or "").strip()
            if not url.startswith(("http://", "https://")):
                return {"ok": False, "error": "open needs a full http(s) URL."}
            result = page.call("Page.navigate", {"url": url})
            if result.get("errorText"):
                info = {"url": url, "problems": [f"navigation_failed: {result['errorText']}. Check the URL or try another source."]}
                return {"ok": False, **info}
            wait_loaded(page)
            return {"ok": True, **page_info(page), **read_text(page)}

        if action == "search":
            query = (cmd.get("value") or cmd.get("text") or "").strip()
            if not query:
                return {"ok": False, "error": "search needs a query in value."}
            engines = {
                "bing": "https://www.bing.com/search?q=",
                "google": "https://www.google.com/search?q=",
                "duckduckgo": "https://html.duckduckgo.com/html/?q=",
            }
            base = engines.get(cmd.get("engine") or "bing", engines["bing"])
            page.call("Page.navigate", {"url": base + urllib.parse.quote_plus(query)})
            wait_loaded(page)
            return {"ok": True, **page_info(page), **read_text(page)}

        if action == "read":
            return {"ok": True, **page_info(page), **read_text(page, int(cmd.get("offset") or 0))}

        if action == "click":
            clicked = element_call(page, FIND_JS, cmd.get("text"), cmd.get("selector"), "el.click(); return (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().slice(0, 80) || true;")
            if clicked is None:
                return {"ok": False, **page_info(page), "error": f"Nothing clickable matches {cmd.get('selector') or repr(cmd.get('text'))}. Read the page to see the links and buttons, then try a different text or selector."}
            wait_loaded(page, 12)
            return {"ok": True, "clicked": clicked, **page_info(page), **read_text(page)}

        if action == "type":
            value = cmd.get("value") or ""
            typed = element_call(
                page,
                FIELD_JS,
                cmd.get("text"),
                cmd.get("selector"),
                "el.focus(); if (el.isContentEditable) { el.textContent = " + json.dumps(value) + "; } else { "
                "const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; "
                "Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, " + json.dumps(value) + "); } "
                "el.dispatchEvent(new Event('input', {bubbles: true})); el.dispatchEvent(new Event('change', {bubbles: true})); return true;",
            )
            if typed is None:
                return {"ok": False, **page_info(page), "error": "No matching text field. Read the page to see the fields (label/placeholder), then try again."}
            if cmd.get("submit"):
                for event in ("keyDown", "keyUp"):
                    page.call("Input.dispatchKeyEvent", {"type": event, "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13, "text": "\r" if event == "keyDown" else ""})
                wait_loaded(page, 15)
            return {"ok": True, **page_info(page), **(read_text(page) if cmd.get("submit") else {})}

        if action == "press":
            key_name = cmd.get("value") or "Enter"
            codes = {"Enter": 13, "Tab": 9, "Escape": 27, "Backspace": 8, "ArrowDown": 40, "ArrowUp": 38, "PageDown": 34, "PageUp": 33}
            for event in ("keyDown", "keyUp"):
                page.call("Input.dispatchKeyEvent", {"type": event, "key": key_name, "windowsVirtualKeyCode": codes.get(key_name, 0)})
            time.sleep(1.0)
            return {"ok": True, **page_info(page)}

        if action == "scroll":
            amount = int(cmd.get("amount") or 3) * 600 * (-1 if cmd.get("direction") == "up" else 1)
            page.js(f"window.scrollBy(0, {amount})")
            time.sleep(0.8)
            return {"ok": True, **page_info(page)}

        if action == "back":
            page.js("history.back()")
            wait_loaded(page, 12)
            return {"ok": True, **page_info(page), **read_text(page)}

        if action == "screenshot":
            shot = page.call("Page.captureScreenshot", {"format": "jpeg", "quality": 55})
            return {"ok": True, **page_info(page), "screenshot": shot.get("data")}

        return {"ok": False, "error": f"Unknown action {action!r}."}
    finally:
        page.ws.close()


def main():
    try:
        cmd = json.loads(sys.argv[1] if len(sys.argv) > 1 else sys.stdin.read())
        result = run(cmd)
    except urllib.error.URLError:
        result = {"ok": False, "error": "browser_not_running"}
    except Exception as error:  # report every failure as data, so the agent can react
        result = {"ok": False, "error": f"{type(error).__name__}: {error}"}
    print(json.dumps(result))


if __name__ == "__main__":
    main()
