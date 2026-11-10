// Agents reply in light markdown. Render **bold** safely (as React nodes, never HTML) and drop
// heading markers; line breaks and bullets come through via whitespace-pre-wrap.
export function FormattedText({ text }: { text: string }) {
  const clean = text.replace(/^#{1,6}\s+/gm, '');
  return clean.split(/(\*\*[^*\n]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? <strong key={i} className="font-semibold">{part.slice(2, -2)}</strong> : part,
  );
}
