# Workflow

Opus is the senior manager: it plans, briefs and checks, and writes no code. DeepSeek Flash is the employee: it does exactly what the brief says and decides nothing. Fable is the wise old advisor Opus talks to when something is critical or confusing. The user approves pushes, merges and anything that can't be undone.

## Roles

| Role | Model | Does | Never |
|---|---|---|---|
| Manager | Opus 5.5 (Claude Code) | reads code, decides, writes briefs, verifies, commits | writes code; hands off a task it hasn't read |
| Executor | DeepSeek v4.1 Flash via omp | carries out the steps in one brief, literally | makes decisions, runs git, widens scope |
| Advisor | Fable 5.2 via Claude Code /advisor | reviews critical work, clears up confusion | gets asked about routine work |
| User | | push, merge into the default branch, irreversible actions | |

## Project setup

Once per project, before the first task:

1. **Git.** Confirm the folder is a git repo. If it isn't, stop and ask the user.
2. **Default branch.** Find it (`main`, `master`, or whatever the remote's HEAD points to). "The default branch" below means that branch.
3. **Project rules.** Find the repo's rule files (`AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md` or similar). "The project rules" below means those files. If there are none, match the style of the surrounding code.
4. **Checks.** Find the commands that prove work: tests, type-check, lint, build. If there are none, each done-check is a specific manual check Opus runs.
5. **Outside provider.** Flash sends what it reads to DeepSeek, and with `--auto-approve` it can read any file, `.env` included. If the repo has secrets or is private, work or client code, ask the user before using Flash.

## The loop

One task at a time.

1. **Read.** Opus reads the code the task touches and traces the flow end to end.
2. **Decide.** Opus settles every choice up front: which files, which functions, what each change is. Flash doesn't think, so nothing is left for it to figure out.
3. **Brief and run.** Start from a clean tree, and note the `git log -1` hash. Write the brief (template below) to a file in Opus's scratchpad, outside the repo, so quotes, `$` and backticks reach Flash unchanged. Then, from the repo root:
   `omp -p --model opencode-go/deepseek-v4.1-flash --auto-approve --max-time 20m @<brief-path> "Follow the attached brief." < /dev/null`
   Keep the message and `< /dev/null`: a run with neither hung in testing. Run it in the background if it may take over 2 minutes.
4. **Verify.** Flash saying "done" doesn't count as proof.
   - `git log -1` still shows the noted hash (Flash didn't commit).
   - `git status --short` shows only the brief's files. Run `git add -N` on new files so the diff includes them.
   - Read the whole `git diff` against the brief.
   - Run the brief's done-check.
5. **Commit or retry.**
   - Passes: commit, following the project rules. If you're on the default branch, create a branch first.
   - Fails once: write the exact failure to a file and continue the same session:
     `omp -p -c --model opencode-go/deepseek-v4.1-flash --auto-approve --max-time 20m @<fix-path> "Follow the attached fix." < /dev/null`
   - Fails twice: Opus is missing something. Consult Fable, then write a smaller, more literal brief in a fresh session. The brief must match the code as Flash left it, or Opus first asks the user to discard Flash's changes.
   - Fails again: stop and tell the user what's blocking.

## Brief template

Write it for someone who follows instructions exactly and fills in nothing.

    Goal: <one sentence>
    Files: <paths to touch; nothing else>
    Context: <what Opus found: functions, callers, constraints>
    Steps:
    1. <one exact change: file, function, what to add/remove/replace>
    2. ...
    Done when: <one command that passes, or the exact manual check Opus will run>
    Rules: follow <the project rules files, by path>; if there are none, match the style of the surrounding code. Do only these steps.
    Never run git. Don't add dependencies.
    If a step doesn't match the code, stop and report it. Don't guess.

## Fable

Fable is Claude Code's advisor. Turn it on with `/advisor fable`. A conversation already in progress keeps its old advisor model until `/clear` or `/compact`. omp runs DeepSeek only.

The advisor sees only this conversation, not Flash's omp session. Before consulting it, Opus puts what it needs into the conversation: the full `git diff` printed in a tool call, or the question, the options and Opus's pick written out.

Consult Fable:

- **Before committing critical work:** deleting or migrating data; auth, secrets or security; money; a public API or file format other code reads.
- **On hard design calls:** a choice that is costly to undo.
- **When confused:** results that don't fit, a cause Opus can't find, or Flash failing twice on the same brief.

Opus re-briefs Flash with Fable's fixes; it doesn't apply them itself. If the advisor is off, Opus says so and asks the user to run `/advisor fable` before going on.

## Stop and ask the user

- before any push, or any merge into the default branch
- before anything irreversible
- when Opus and Fable disagree
- when project setup finds a blocker (no git repo, or code that shouldn't go to an outside provider)
