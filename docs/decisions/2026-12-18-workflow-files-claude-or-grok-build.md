# Workflow files may be built in a Claude session or in Grok Build (NEWS-475)

**Decision:** Changes under `.github/workflows` may be built in a Claude session (claude.ai or Claude Code) or in Grok Build (formerly Cursor), as Phil picks per ticket. This replaces the session rule that sent all workflow work to Cursor.

**Why:** that rule was written before Claude sessions took over most of the development. NEWS-432 and NEWS-475 were both built in Claude sessions at Phil's request.

**What it rules out:** nothing for the `@claude` GitHub action. Its builder still treats CI and release config as outside Small, and still leaves `.github/workflows` alone.
