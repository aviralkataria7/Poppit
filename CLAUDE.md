
Delegation to save usage Hand easy jobs to the quick-helper subagent (runs on Haiku) instead of doing them yourself:

searching files or code, reading logs, listing folders renaming or moving files one-line or trivial edits Keep the hard work yourself: planning, debugging, architecture, and changes that span several files. If quick-helper reports a task is harder than expected, take it over.


UI rule: no browser popups Never use window.confirm, window.alert or window.prompt (or confirm/alert/prompt). Every confirmation uses the app's own dialog, components/ui/confirm-dialog.tsx (ConfirmDialog), the same look as "Delete this plan?". Messages and errors show inline in the page, not in an alert.
