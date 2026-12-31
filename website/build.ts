// Writes the website into public/, from what the app is now: its version,
// languages and screenshots. Run it with `bun website/build.ts`.
import { copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { escapeHTML } from "bun";
import catalog from "../ext/dictation/src/catalog.json";

const R = join(import.meta.dir, "..");
const P = join(R, "website/public");
const SITE = "https://tinyscribe.dunkbing.dev";
const API = "https://api.github.com/repos/dunkbing/tinyscribe/releases?per_page=20";

const write = (name: string, text: string) => writeFileSync(join(P, name), text);

type Release = { draft: boolean; tag_name: string; assets: { browser_download_url: string }[] };
const answer = await fetch(API, { headers: { "User-Agent": "tinyscribe-website" }, signal: AbortSignal.timeout(30_000) });
if (!answer.ok) throw new Error(`GitHub answered ${answer.status} for the releases.`);
const files = ((await answer.json()) as Release[])
  .filter((r) => !r.draft)
  .flatMap((r) => r.assets.map((a) => ({ url: a.browser_download_url, version: r.tag_name.replace(/^v/, "") })));
// The newest version with a Mac download: the one in nsh.json may not be out yet.
const mac = files.find((f) => f.url.endsWith(".dmg"));
if (!mac) throw new Error("No release has a Mac download.");
const { url: DMG, version: V } = mac;
// The Store's copy is signed, so Windows doesn't warn about it as it does about the installer on GitHub.
const STORE = "https://apps.microsoft.com/detail/9NV70X8D1P7X";
const linux = files.find((f) => f.url.endsWith(".deb"));
const SYSTEMS = "Mac, Windows and Linux";
const WINDOWS = "Windows 10 (1809) or later on x86_64";

for (const name of ["light", "dark"]) copyFileSync(join(R, `docs/${name}.png`), join(P, `tinyscribe-${name}.png`));
const langs = [...new Set(catalog.models.flatMap((m) => m.languages.map((l) => l.name)))].sort();
const N = langs.length;
const FAQ = [
  ["Does TinyScribe send my recordings anywhere?", "No. Speech is recognized by a model that runs on your computer, and notes are files on your disk. Text leaves your computer only through an agent you use: when you ask it to work on a note, or let agents in your terminal use TinyScribe."],
  ["Does a bot join my call?", "No. TinyScribe records your microphone and what your computer plays, so nobody new appears in the meeting. That works with Zoom, Google Meet, Teams, FaceTime or anything else you can hear. Tell people when you record them; in many places the law asks for it."],
  ["What format are my notes in?", "Markdown. The transcript is written into the note, a line for each turn with its time and speaker, next to whatever you write yourself. Edit it as formatted text or as the Markdown itself, with Vim mode if you like, and copy or export it as it is."],
  ["Can Claude Code listen to a video?", "Not by itself, but it can with TinyScribe. Turn on “Let agents use TinyScribe” in the settings, then give Claude Code, Codex or Gemini CLI an audio or video file. The agent runs the tinyscribe command, which writes down what is said on your computer, in the language it hears."],
  ["Does it work offline?", "Yes. Each language is one download of about 30 to 40 MB. After that, recording and transcription need no internet."],
  ["Which AI agents can I use?", "Claude Code, Codex and Gemini CLI, with the sign-in you already have, or any command that reads text and prints an answer. With a local model, such as one run by Ollama, the summary stays on your computer too."],
  ["Can it transcribe a file I already have?", "Yes. Drop in audio or video: MP3, M4A, WAV, FLAC, OGG, Opus, MP4, MOV, MKV or WebM. Each file becomes a note."],
  ["Can it transcribe a YouTube video?", "Yes, if you have yt-dlp, a free tool, on your computer. Choose YouTube link under the transcribe button and paste the address. The sound is fetched, turned into a note on your computer, and the fetched file is deleted. Use it for videos you may download."],
  ["Can I correct the transcript?", "Yes. It is part of the note, so click and type. You can also list names and terms in Settings, and TinyScribe listens for them so that it spells them right, or have it write something else for what it hears: my email = me@example.com."],
  ["Which languages is the app itself in?", "English, Vietnamese and Japanese. It follows your system, or choose one in the settings. That is only the buttons and menus: it can transcribe " + N + " languages."],
  ["What does it cost?", "Nothing. Every feature is free, with no trial, account or limit."],
  ["What do I need to run it?", "A Mac with Apple silicon and macOS 14.6 or later, " + WINDOWS + ", or Linux on x86_64 with GTK 4.14 or later, such as Ubuntu 24.04."],
];
const app = {"@context":"https://schema.org","@graph":[
 {"@type":"SoftwareApplication","@id":SITE+"/#app","name":"TinyScribe","url":SITE+"/","description":`A notes app for ${SYSTEMS} that records calls and thoughts, transcribes them on your computer and hands them to your own AI agent.`,"applicationCategory":"BusinessApplication","operatingSystem":"macOS 14.6 or later (Apple silicon), " + WINDOWS + ", Linux x86_64","softwareVersion":V,"downloadUrl":DMG,"image":SITE+"/og.png","screenshot":SITE+"/tinyscribe-light.png","isAccessibleForFree":true,
  "featureList":[`On-device speech recognition in ${N} languages`,"Records the microphone and the computer's audio as separate speakers","Works with Claude Code, Codex, Gemini CLI or any command","Dictation into any app with a global shortcut","Transcribes audio and video files, and YouTube links with yt-dlp","Notes and transcripts in one Markdown document","Formatted and Markdown editing, with an optional Vim mode","Shortcuts for everything","Exports Markdown and PDF","A command that lets AI agents hear audio and video files"],
  "offers":{"@type":"Offer","price":"0","priceCurrency":"USD"},
  "author":{"@type":"Person","name":"dunkbing","url":"https://github.com/dunkbing"},"sameAs":["https://github.com/dunkbing/tinyscribe"]},
 {"@type":"WebSite","@id":SITE+"/#site","name":"TinyScribe","url":SITE+"/"},
 {"@type":"FAQPage","mainEntity":FAQ.map(([q, a]) => ({"@type":"Question","name":q,"acceptedAnswer":{"@type":"Answer","text":a}}))}]};

function head(title: string, desc: string, path: string, ld?: object, kind = "website") {
  // A "</script>" in the data would end it.
  const data = ld ? `<script type="application/ld+json">${JSON.stringify(ld).replaceAll("</", "<\\/")}</script>\n` : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHTML(title)}</title>
<meta name="description" content="${escapeHTML(desc)}">
<link rel="canonical" href="${SITE}${path}">
<meta name="color-scheme" content="light dark">
<meta property="og:type" content="${kind}">
<meta property="og:site_name" content="TinyScribe">
<meta property="og:title" content="${escapeHTML(title)}">
<meta property="og:description" content="${escapeHTML(desc)}">
<meta property="og:url" content="${SITE}${path}">
<meta property="og:image" content="${SITE}/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="TinyScribe. Notes that listen.">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/icon.png">
<link rel="stylesheet" href="/style.css">
<script src="/os.js"></script>
${data}</head>
`;
}
const NAV = `<body>
<a class="skip" href="#main">Skip to content</a>
<header class="bar">
  <a class="name" href="/"><img src="/icon.svg" alt="" width="28" height="28">TinyScribe</a>
  <nav aria-label="Main">
    <a href="/transcribe-calls-on-mac">Guide</a>
    <a href="https://github.com/dunkbing/tinyscribe">GitHub</a>
  </nav>
</header>
<main id="main">
`
const FOOT = `</main>
<footer>
  <p>TinyScribe is made by <a href="https://github.com/dunkbing">dunkbing</a>.</p>
  <nav aria-label="More">
    <a href="/privacy">Privacy</a>
    <a href="https://github.com/dunkbing/tinyscribe/releases">Releases</a>
    <a href="https://github.com/dunkbing/tinyscribe/issues">Help</a>
  </nav>
</footer>
</body>
</html>
`
const faq = FAQ.map(([q, a]) => `      <div class="line">
        <h3>${escapeHTML(q)}</h3>
        <p>${escapeHTML(a)}</p>
      </div>`).join("\n");
// One shows, by the class `os.js` gives the page; without it, the Mac's.
const hero = [
  { os: "mac", href: DMG, label: "Download for Mac", others: "Windows or Linux", needs: `Version ${V}. macOS 14.6 or later, Apple silicon.` },
  { os: "windows", href: STORE, label: "Get it from Microsoft Store", others: "Mac or Linux", needs: `${WINDOWS}.` },
  { os: "linux", href: "#install", label: "Install on Linux", others: "Mac or Windows", needs: `Version ${linux?.version ?? V}. x86_64 with GTK 4.14 or later.` },
].map((d) => `    <div class="for ${d.os}">
      <p class="get">
        <a class="button" href="${d.href}">${d.label}</a>
        <a class="quiet" href="#install">Install on ${d.others}</a>
      </p>
      <p class="small">Free. ${d.needs}</p>
    </div>`).join("\n");
const index = head(`TinyScribe: private call transcription and notes for ${SYSTEMS}`,
  `Record a call or a thought and read it as it is said. TinyScribe transcribes ${N} languages on your own computer and hands notes to Claude Code, Codex or any agent you use.`, "/", app) + NAV + `  <section class="hero">
    <div class="wave" aria-hidden="true">${"<i></i>".repeat(5)}</div>
    <h1>Notes that listen.</h1>
    <p class="lead">TinyScribe writes down your calls and your thoughts on your own computer, then hands them to the AI agent you already use.</p>
${hero}
  </section>

  <figure class="shot">
    <picture>
      <source srcset="/tinyscribe-dark.png" media="(prefers-color-scheme: dark)">
      <img src="/tinyscribe-light.png" width="1180" height="760" alt="A call transcribed in TinyScribe. The list of notes is on the left, who said what in the middle, and the agent's summary on the right." fetchpriority="high">
    </picture>
  </figure>

  <section class="said" data-at="0:04">
    <h2>It stays on your computer</h2>
    <p>The speech model runs inside the app. There is no account and no server of ours, and it works with the internet off. Notes are plain files on your disk.</p>
  </section>

  <section class="said" data-at="0:11">
    <h2>Both sides of a call, without a bot</h2>
    <p>TinyScribe hears your microphone and what your computer plays, and keeps them apart as <b>Me</b> and <b>Others</b>. Nothing joins the meeting, so it works with Zoom, Meet, Teams or a phone call on speaker. <a href="/transcribe-calls-on-mac">See how to transcribe a call on a Mac</a>.</p>
  </section>

  <section class="said" data-at="0:18">
    <h2>One note, in Markdown</h2>
    <p>What was said is written into the note, each turn with its time and speaker, next to what you type yourself. Edit it as formatted text or as plain Markdown, with Vim mode if you like it. Put the cursor on a line and press Play to hear it again.</p>
  </section>

  <section class="said" data-at="0:23">
    <h2>Your agent does the rest</h2>
    <p>Ask for a summary, action items, a clean copy or a follow-up email. TinyScribe runs Claude Code, Codex, Gemini CLI or your own command with your sign-in, and sends a note only when you ask.</p>
  </section>

  <section class="said" data-at="0:27">
    <h2>Give your agent ears</h2>
    <p>Send Claude Code a screen recording, and it cannot hear it. Turn on “Let agents use TinyScribe” in the settings, and it can: agents in your terminal get a <kbd>tinyscribe</kbd> command that writes down any audio or video, with a time for each sentence, and reads your notes when you ask about them.</p>
  </section>

  <section class="said" data-at="0:31">
    <h2>Talk into any app</h2>
    <p>Press <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>Space</kbd>, say it, and the text is pasted where you were typing. <kbd>Esc</kbd> throws it away, and <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>V</kbd> pastes the last one again. Every capture is kept as a note too.</p>
  </section>

  <section class="said" data-at="0:38">
    <h2>Files you already have</h2>
    <p>Drop in a voice memo, a podcast or a video and get its text. With yt-dlp on your computer, a YouTube link works too. Export any note as Markdown or PDF.</p>
  </section>

  <section class="said" data-at="0:42">
    <h2>Hands on the keyboard</h2>
    <p>Record, search, ask your agent and switch editors without the mouse. A command palette goes to any note or command by name. Every shortcut is listed in the settings and shown on its button.</p>
  </section>

  <section class="said" data-at="0:45">
    <h2>${N} languages</h2>
    <p>Pick the ones you speak. With several, TinyScribe tells which one it hears.</p>
    <details>
      <summary>All languages</summary>
      <p class="langs">${escapeHTML(langs.join(", "))}</p>
    </details>
  </section>

  <section class="said" data-at="0:52">
    <h2>Free</h2>
    <p>Every feature, with no trial, account or limit.</p>
  </section>

  <section class="said" id="install" data-at="0:58">
    <h2>Install</h2>
    <h3>Mac</h3>
    <p><a href="${DMG}">Download TinyScribe for Mac</a>, open it and drag TinyScribe to Applications. It needs macOS 14.6 or later and Apple silicon.</p>
    <h3>Windows</h3>
    <p><a href="${STORE}">Get TinyScribe from the Microsoft Store</a>. It needs ${WINDOWS}.</p>
    <h3>Linux</h3>
    <p>On x86_64 with GTK 4.14 or later, such as Ubuntu 24.04:</p>
    <pre tabindex="0"><code>curl -fsSL https://github.com/dunkbing/tinyscribe/releases/latest/download/install.sh | sh</code></pre>
    <p>There is also a .deb and an AppImage among the <a href="https://github.com/dunkbing/tinyscribe/releases">releases</a>.</p>
  </section>

  <section class="said" id="faq" data-at="1:06">
    <h2>Questions</h2>
    <div class="talk">
${faq}
    </div>
  </section>
` + FOOT;
write("index.html", index);
const STEPS = [
  ["Install TinyScribe and pick your language","Download TinyScribe, open it and choose the language of the call. It downloads once, about 30 to 40 MB."],
  ["Choose Mic + computer audio","Next to the Record button, choose Mic + computer audio. The microphone is you; the computer's audio is everyone else."],
  ["Press Record and allow the audio","The first time, macOS asks whether TinyScribe may use the microphone and record system audio. Allow both. The sound stays on your Mac."],
  ["Have the call","The text appears as people speak, marked Me and Others. Write your own notes in the same place; what was said is added after them."],
  ["Press Stop, then ask your agent","Ask for a summary, action items or a follow-up email, or export the note as Markdown or PDF."],
];
const howto = {"@context":"https://schema.org","@type":"HowTo","name":"How to transcribe a call on a Mac without a bot","description":"Record and transcribe a Zoom, Meet or Teams call on your Mac, on the device, with TinyScribe.","image":SITE+"/og.png","step":STEPS.map(([a, b], i) => ({"@type":"HowToStep","position":i+1,"name":a,"text":b}))};
const guide = head('How to transcribe a call on a Mac without a bot','Transcribe Zoom, Google Meet, Teams or FaceTime calls on your Mac, on the device and without a bot in the meeting. Five steps, plus what to check when a voice is missing.','/transcribe-calls-on-mac',howto,'article') + NAV + `  <article class="page">
    <h1>How to transcribe a call on a Mac without a bot</h1>
    <p class="lead">Record what your Mac plays along with your microphone, and turn both into text on the Mac itself. TinyScribe does this in five steps, and nobody new appears in the meeting.</p>
    <ol class="steps">
` + STEPS.map(([a, b]) => `      <li><h2>${escapeHTML(a)}</h2><p>${escapeHTML(b)}</p></li>`).join("\n") + `
    </ol>
    <p><a class="button" href="${DMG}">Download for Mac</a></p>
    <h2>Which apps does it work with?</h2>
    <p>Any that you can hear: Zoom, Google Meet, Microsoft Teams, FaceTime, Slack, Discord, or a video in the browser. TinyScribe listens to the Mac's sound, not to the app.</p>
    <h2>The other people are missing from the transcript</h2>
    <p>Open System Settings, Privacy &amp; Security, Screen &amp; System Audio Recording, and allow TinyScribe there. Then check that Mic + computer audio is still chosen.</p>
    <h2>My own voice is marked Others too</h2>
    <p>Without headphones, your microphone hears the speakers. Wear headphones and the two stay apart.</p>
    <h2>Do I have to tell people?</h2>
    <p>Yes, tell them. In many places everyone on the call must agree to a recording, and it is good manners everywhere else.</p>
    <h2>Can I do this for a recording I already have?</h2>
    <p>Yes. Drop the audio or video file on TinyScribe. A file has one track, so its speakers are not told apart.</p>
  </article>
` + FOOT;
write("transcribe-calls-on-mac.html", guide);
const privacy = head('Privacy: what TinyScribe keeps and what leaves your computer','TinyScribe recognizes speech on your computer and keeps notes on your disk. This page lists every connection the app makes and what each one sends.','/privacy') + NAV + `  <article class="page">
    <h1>Privacy</h1>
    <p class="lead">Your recordings and notes stay on your computer. TinyScribe has no account, no analytics and no server that receives them.</p>
    <h2>What TinyScribe keeps</h2>
    <p>Notes, transcripts and, if you leave that on, the sound are files in your user folder. Deleting a note deletes its sound with it.</p>
    <h2>What connects to the internet</h2>
    <ul>
      <li><b>Languages.</b> Speech models are downloaded from their public hosts, GitHub and Hugging Face, when you pick a language.</li>
      <li><b>Your agent.</b> When you ask, the note you chose, or all your notes if you say so, goes to the agent you picked. What happens to it there is covered by that agent's own terms.</li>
      <li><b>Agents in your terminal.</b> With “Let agents use TinyScribe” on, which it is not at first, they can run a command that transcribes files and reads your notes. What they read goes to the service behind them.</li>
      <li><b>YouTube links.</b> When you paste one, yt-dlp on your computer gets the sound from YouTube, which sees the request as it would a visit.</li>
      <li><b>Updates.</b> TinyScribe asks GitHub when it starts and once a day whether there is a new version.</li>
    </ul>
    <h2>This website</h2>
    <p>It sets no cookies and has no analytics. It is hosted by Cloudflare, which handles the requests your browser makes.</p>
    <h2>Questions</h2>
    <p>Ask in the <a href="https://github.com/dunkbing/tinyscribe/issues">issues on GitHub</a>. They are public, so leave out anything private.</p>
  </article>
` + FOOT;
write("privacy.html", privacy);
write("404.html", head('Page not found | TinyScribe','This page does not exist.','/404').replace('<link rel="canonical" href="'+SITE+'/404">','<meta name="robots" content="noindex">') + NAV + `  <article class="page"><h1>Nothing was said here</h1><p class="lead">This page does not exist. <a href="/">Go to the start</a>.</p></article>
`+FOOT);
// When something the pages are made of last changed.
const D = Bun.spawnSync(["git", "log", "-1", "--format=%cs", "--", "website", "nsh.json", "docs"], { cwd: R }).stdout.toString().trim();
const urls = ["/", "/transcribe-calls-on-mac", "/privacy"].map((p) => `  <url><loc>${SITE}${p}</loc><lastmod>${D}</lastmod></url>\n`).join("");
write("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}</urlset>\n`);
write("robots.txt", `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);
write("llms.txt", `# TinyScribe

> TinyScribe is a notes app for ${SYSTEMS} that records calls and thoughts, transcribes them on the user's computer, and hands notes to the user's own AI agent (Claude Code, Codex, Gemini CLI or any command).

- Speech recognition: on the device, ${N} languages, works offline after a download of about 30 to 40 MB per language
- Calls: records the microphone and the computer's audio as two speakers, "Me" and "Others"; no bot joins the meeting
- Notes: one Markdown document each, with the transcript in it as lines such as \`- **[00:18] Others:** Agreed.\`; formatted or Markdown editing, an optional Vim mode in both, a command palette, shortcuts for everything
- Dictation: Ctrl+Shift+Space in any app, and the text is pasted there; Esc cancels, Ctrl+Alt+V pastes the last one again; the user can list words to replace
- Files: transcribes MP3, M4A, WAV, FLAC, OGG, Opus, MP4, MOV, MKV and WebM, and YouTube links when yt-dlp is installed; exports Markdown and PDF
- App language: English, Vietnamese or Japanese, as the system or as chosen in the settings
- For agents: a setting adds the \`tinyscribe\` command and a skill that explains it to Claude Code, Codex and Gemini CLI. \`tinyscribe video.mp4\` prints what is said with a time for each sentence, detecting the language; \`tinyscribe notes WORDS\` and \`tinyscribe note ID\` find and read the user's notes
- Price: free, every feature
- Needs: macOS 14.6 or later on Apple silicon, ${WINDOWS}, or Linux x86_64 with GTK 4.14 or later
- Version: ${V}
- Source: open to read and build for yourself under PolyForm Strict 1.0.0 (not an open source license)

## Pages

- [TinyScribe](${SITE}/): what it does, price, install, questions
- [How to transcribe a call on a Mac without a bot](${SITE}/transcribe-calls-on-mac): steps and fixes
- [Privacy](${SITE}/privacy): every connection the app makes
- [Source code](https://github.com/dunkbing/tinyscribe)

## Questions

` + FAQ.map(([q, a]) => `### ${q}\n\n${a}`).join("\n\n") + "\n");
console.log(`TinyScribe ${V}, ${N} languages`);
