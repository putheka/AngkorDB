/**
 * Look at the real Windows app and keep pictures of it (ANG-248). The app is started with
 * `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`, so this can talk to its
 * page the way the developer tools do. It saves a connection to the test database, opens a table,
 * runs a query and opens the settings.
 *
 *   node dev/windows/look.mjs <folder for the pictures>
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const OUT = resolve(process.argv[2] ?? "screens");
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const problems = [];

/** What a Windows user should never read. */
const MAC_WORDS = /[⌘⌥⇧⌃⌫]|\bMac\b|macOS|Finder|Keychain|Touch ID|Homebrew/;

async function pages() {
  for (let i = 0; i < 60; i++) {
    try {
      const all = await (await fetch("http://127.0.0.1:9222/json")).json();
      const found = all.filter((t) => t.type === "page");
      if (found.length > 0) return found;
    } catch {
      // not listening yet
    }
    await sleep(500);
  }
  throw new Error("The app's page did not show up within 30 s");
}

async function attach(target) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done, fail) => {
    socket.onopen = done;
    socket.onerror = () => fail(new Error("could not reach the page"));
  });
  let last = 0;
  const waiting = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === "Runtime.exceptionThrown") {
      const thrown = message.params.exceptionDetails;
      problems.push(`error in the page: ${thrown.exception?.description ?? thrown.text}`);
    }
    const answer = waiting.get(message.id);
    if (!answer) return;
    waiting.delete(message.id);
    if (message.error) answer.fail(new Error(message.error.message));
    else answer.done(message.result);
  };
  const send = (method, params = {}) =>
    new Promise((done, fail) => {
      waiting.set(++last, { done, fail });
      setTimeout(
        () => fail(new Error(`no answer to ${method} within 20 s: the app hangs`)),
        20_000,
      );
      socket.send(JSON.stringify({ id: last, method, params }));
    });
  const run = async (expression) => {
    const r = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    }
    return r.result.value;
  };
  await send("Runtime.enable");
  await send("Page.enable");
  return { send, run };
}

/** The whole screen, for what the page can't see: the window's frame and its shadow. */
function wholeScreen(name) {
  const script = `
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $i = New-Object System.Drawing.Bitmap $b.Width, $b.Height
    [System.Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
    $i.Save('${join(OUT, `${name}.png`)}')`;
  try {
    execFileSync("powershell", ["-NoProfile", "-Command", script], { stdio: "pipe" });
  } catch (e) {
    problems.push(`no picture of the whole screen: ${String(e.message).slice(0, 300)}`);
  }
}

/** What runs of the app and its web view, and how it was started. */
function running() {
  const script = `
    Get-CimInstance Win32_Process |
      Where-Object { $_.Name -in 'angkordb.exe', 'msedgewebview2.exe' } |
      ForEach-Object { "$($_.Name): $($_.CommandLine)" }`;
  const lines = execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.startsWith("angkordb") || !line.includes("--type="));
  return lines.map((line) => line.trim().slice(0, 900)).filter(Boolean);
}

/** Controls and labels whose text does not fit and is not shortened on purpose. */
const CUT_TEXT = `[...document.querySelectorAll('button, kbd, [role=tab], [role=menuitem], label, h1, h2, p')]
  .filter((e) => e.getClientRects().length > 0 && e.scrollWidth > e.clientWidth + 1)
  .filter((e) => !['ellipsis'].includes(getComputedStyle(e).textOverflow))
  .filter((e) => getComputedStyle(e).display !== 'inline' && e.clientWidth > 1)
  .map((e) => (e.innerText || e.ariaLabel || '').trim().slice(0, 60))`;

async function picture(page, name) {
  await sleep(700);
  const { data } = await page.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, "base64"));
  const text = await page.run("document.body.innerText");
  for (const line of text.split("\n")) {
    if (MAC_WORDS.test(line)) problems.push(`${name}: Mac words in “${line.trim().slice(0, 120)}”`);
  }
  for (const cut of await page.run(CUT_TEXT)) problems.push(`${name}: cut off: “${cut}”`);
  console.log(`${name}: ${text.length} characters`);
}

/** Wait until something is there; `what` names it when it never comes. */
async function until(page, expression, what) {
  for (let i = 0; i < 60; i++) {
    if (await page.run(`Boolean(${expression})`)) return;
    await sleep(250);
  }
  throw new Error(`not there after 15 s: ${what}`);
}

const named = (name, selector) =>
  `[...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.getClientRects().length > 0 && e.textContent.trim().startsWith(${JSON.stringify(name)}))`;

async function click(page, name, selector) {
  const element = named(name, selector);
  await until(page, element, name);
  const at = await page.run(
    `(() => { const b = ${element}.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`,
  );
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
    await page.send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
  }
}

const CTRL = 2;
async function press(page, key, code, number, modifiers = CTRL) {
  const event = { key, code, windowsVirtualKeyCode: number, modifiers };
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...event });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
}

const invoke = (command, args = {}) =>
  `window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`;

async function look() {
  const page = await attach((await pages())[0]);
  await until(page, "document.querySelector('#root')?.childElementCount", "the app");
  await picture(page, "01-welcome");
  wholeScreen("02-window");

  const saved = await page.run(
    invoke("save_connection", {
      config: {
        id: "",
        name: "Test database",
        host: "localhost",
        port: 54329,
        user: "angkor",
        database: "angkordb_dev",
        sslMode: "disable",
        color: "green",
        group: null,
        safeMode: "off",
        hasPassword: false,
      },
      // Kept in Credential Manager, and read from there to connect.
      password: { kind: "set", value: "angkor" },
      sshSecret: null,
      sslKeySecret: null,
      sshJumpSecret: null,
    }),
  );
  await page.run(`location.hash = "#open=${saved.id}"; location.reload()`).catch(() => undefined);
  await click(page, "users", "[role=treeitem]");
  await sleep(2500);
  await picture(page, "03-table");

  await press(page, "t", "KeyT", 84);
  await until(page, "document.querySelector('.cm-content')", "the SQL editor (Ctrl+T)");
  await page.run("document.querySelector('.cm-content').focus()");
  await page.send("Input.insertText", {
    text: "select id, email, country, balance from users order by balance desc limit 20;",
  });
  await press(page, "Enter", "Enter", 13);
  await sleep(2500);
  await picture(page, "04-query");

  await press(page, "k", "KeyK", 75);
  await picture(page, "05-search");
  await press(page, "Escape", "Escape", 27, 0);

  await page.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "dark" }],
  });
  await picture(page, "06-dark");

  // Screens that draw everything larger. The window stays as large as it is, so less fits.
  for (const scale of [1.25, 1.5]) {
    const size = await page.run("({ width: innerWidth, height: innerHeight })");
    await page.send("Emulation.setDeviceMetricsOverride", {
      width: Math.round(size.width / scale),
      height: Math.round(size.height / scale),
      deviceScaleFactor: scale,
      mobile: false,
    });
    await picture(page, `06-scale-${scale * 100}`);
    await page.send("Emulation.clearDeviceMetricsOverride");
    await sleep(300);
  }

  await press(page, "F10", "F10", 121, 0);
  await until(page, "document.querySelector('[role=menu]')", "the app menu (F10)");
  await picture(page, "06-menu");
  await press(page, "Escape", "Escape", 27, 0);

  // The window's own buttons.
  const width = await page.run("outerWidth");
  for (const [button, wanted] of [
    ["Maximize", `outerWidth !== ${width}`],
    ["Restore", `outerWidth === ${width}`],
  ]) {
    await page.run(`document.querySelector('button[aria-label^="${button}"]')?.click()`);
    await until(page, wanted, `the window after ${button}`);
  }

  const { accentColor } = await page.run(invoke("display_options"));
  if (!accentColor) problems.push("no accent color of Windows");

  // Another window, made by the app while it runs, and the settings.
  const before = (await pages()).length;
  await press(page, "n", "KeyN", 78, CTRL + 8);
  for (let i = 0; i < 40 && (await pages()).length === before; i++) await sleep(250);
  if ((await pages()).length === before) problems.push("Ctrl+Shift+N opened no window");

  await page.run(invoke("open_settings"));
  let settings;
  for (let i = 0; i < 40 && !settings; i++) {
    settings = (await pages()).find((t) => t.url.includes("#settings"));
    await sleep(250);
  }
  if (!settings) throw new Error("the settings window did not open");
  const window = await attach(settings);
  await until(window, "document.querySelector('#root')?.childElementCount", "the settings");
  for (const section of ["General", "Look", "Safety", "Shortcuts"]) {
    await click(window, section, "button, [role=tab], a");
    await picture(window, `07-settings-${section.toLowerCase()}`);
  }
  wholeScreen("08-windows");
}

/** The picture of the app's file, as the taskbar and the Start menu show it. */
function icon() {
  const script = `
    Add-Type -AssemblyName System.Drawing
    $exe = (Get-Process angkordb | Select-Object -First 1).Path
    [System.Drawing.Icon]::ExtractAssociatedIcon($exe).ToBitmap().Save('${join(OUT, "09-icon.png")}')`;
  execFileSync("powershell", ["-NoProfile", "-Command", script], { stdio: "pipe" });
}

let failed = false;
try {
  icon();
  await look();
} catch (e) {
  failed = true;
  problems.unshift(`stopped: ${e.message}`);
  problems.push(...running());
  wholeScreen("99-stopped");
}
// On the run's page, where no sign-in is needed to read it.
const told = [...new Set(problems)].slice(0, 60).join("%0A") || "nothing to report";
console.log(`::${failed ? "error" : "notice"} title=Windows look::${told.replaceAll("\n", "%0A")}`);
process.exit(failed ? 1 : 0);
