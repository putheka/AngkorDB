<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" alt="" width="96" height="96" />
</p>

<h1 align="center">AngkorDB</h1>

<p align="center">
  <b><a href="https://angkordb.vercel.app/download">Download for macOS</a></b>
  &nbsp;or&nbsp;
  <b><a href="https://angkordb.vercel.app/#demo">try it in your browser</a></b>
</p>

<p align="center">
  A free PostgreSQL client. Browse and edit rows, write SQL, see your schema.<br />
  No account. No telemetry.
</p>

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/workbench-light.webp" />
  <img src="docs/screenshots/workbench-dark.webp" alt="AngkorDB with the explorer on the left, a SQL query on top and its results below" />
</picture>

## Install

### On a Mac

You need macOS 11 or newer. The download is about 14 MB.

1. [Download the DMG](https://angkordb.vercel.app/download) and drag AngkorDB to Applications.
2. Open it. macOS stops it the first time, because the app is not notarized yet.
3. Go to **System Settings → Privacy & Security** and click **Open Anyway**.

**macOS says the app is "damaged"?** Run this once, then open it again:

```bash
xattr -cr /Applications/AngkorDB.app
```

Updates install from inside the app: **AngkorDB → Check for Updates…**

### On Windows (beta)

You need Windows 10 or 11, and version 0.6.0 or newer of AngkorDB. The download is about 7 MB.

1. Download the file that ends in `x64-setup.exe` from [the latest release](https://github.com/putheka/AngkorDB/releases/latest).
2. Open it. Windows warns you the first time, because the app has no certificate yet.
3. Click **More info**, then **Run anyway**.

Updates install from inside the app: the **…** menu, **Check for updates**.

## First five minutes

1. Click **New connection** and fill in your server.
2. Click a table in the explorer to see its rows.
3. Double-click a cell to edit it. Nothing is sent yet.
4. Click **Review** to see each value before and after, or the SQL that will run, then **Save**.
5. Press <kbd>⌘K</kbd> to find any command, or <kbd>⌘P</kbd> to find any table. On Windows, use <kbd>Ctrl</kbd> for <kbd>⌘</kbd>.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/review-light.webp" />
  <img src="docs/screenshots/review-dark.webp" alt="The Preview SQL window with two UPDATE statements in one transaction" width="690" />
</picture>

## What it does

**Every day**

- **Many connections at once.** Each keeps its own tabs. <kbd>⇧⌘N</kbd> opens another window.
- **Data grid.** Sort, filter, edit, follow foreign keys. Status values get a color.
- **SQL editor.** Autocomplete, several results, history, saved queries, optional Vim keys.
- **Explain.** The plan as a tree, with the most expensive step marked.
- **ER diagrams.** See the schema, draw a foreign key, export as PNG or SVG.

**When you need it**

- **Structure and admin.** Columns, indexes, constraints, DDL, roles and live activity.
- **Search everywhere.** Find a value in every column of a schema.
- **Data compare.** Diff a table in two databases, then sync it.
- **Test data and notebooks.** Fill a table with valid rows. Keep notes, queries and results in one file.
- **Import, export, backup.** CSV and JSON in. CSV, JSON, SQL and Markdown out. `pg_dump` for backups.

**To stay safe**

- **Safe mode.** Per connection: confirm writes, ask for Touch ID or Windows Hello, or read-only.
- **One transaction.** Your grid edits are all saved, or none are.
- **SSH tunnels.** Password, key or `ssh-agent`, with a jump host.
- **SSL** up to Verify Full.
- **Passwords** stay in the macOS Keychain, or in Windows Credential Manager.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/diagram-light.webp" />
  <img src="docs/screenshots/diagram-dark.webp" alt="An ER diagram of eight tables joined by their foreign keys" />
</picture>

<sub>The screenshots show the browser demo, with made-up data.</sub>

## Run it from source

You need Node.js 20 or newer, stable Rust and the Xcode Command Line Tools. On Windows: the Visual Studio C++ Build Tools instead of Xcode.

1. Get the code:

   ```bash
   git clone https://github.com/putheka/AngkorDB.git && cd AngkorDB
   ```

2. Install the packages:

   ```bash
   npm install
   ```

3. Start the app, with hot reload:

   ```bash
   npm run tauri dev
   ```

Only changing the UI? `npm run dev` runs it at `localhost:1420` with sample data. You don't need Rust or a database.

| Command              | What it does                                            |
| -------------------- | ------------------------------------------------------- |
| `npm run check`      | Types, lint, format, unit and Rust tests                |
| `npm run db:up`      | Starts a test Postgres 16 in Docker, for the Rust tests |
| `npm run bindings`   | Exports the Rust commands and types to TypeScript       |
| `npm run build:demo` | Builds the browser demo that the website shows          |

<details>
<summary><b>Make a release</b></summary>

1. Set the same version in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`.
2. Push a tag like `v0.6.0`. The [Release workflow](.github/workflows/release.yml) builds a universal DMG and the Windows installer as one draft.
3. Wait for both jobs, test the draft, then publish it. Publishing offers the update to every installed app.

</details>

## Contribute

1. [Open an issue](https://github.com/putheka/AngkorDB/issues/new) that says what is wrong or missing.
2. For a code change, wait for a reply there first.
3. Run `npm run check` before you open the pull request.

The UI is React and TypeScript, the backend is Rust with `tokio-postgres`, and [Tauri 2](https://tauri.app) joins them. [MIT license](LICENSE).
