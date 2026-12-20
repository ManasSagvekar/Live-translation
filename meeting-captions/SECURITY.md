# Security review, 20 December 2026

I attacked the extension in real Chrome twice: first with 19 attacks on the original version, then with 7 more after the free speech services were added. The attackers were a hostile meeting page, a script on another tab, a hostile participant, a compromised speech or download service, someone on the same network, and someone reading the disk. 17 got through at first. All 26 are held off now.

Repeat it with `npm run test:security`. Set `EXT=<folder>` to attack another version.

## What got through, and the fix

| # | Severity | Attack | What happened | Fix |
| --- | --- | --- | --- | --- |
| 1 | High | A script inside a web page sends the extension's internal commands | Forged a caption in the panel and silently killed the capture while it still said "on" | Internal commands are accepted only from the extension's own pages (`lib/safety.js`, `isOwnPage`) |
| 2 | High | The tab leaves the meeting site | Another site's audio kept going to the speech service | Captions stop when the tab changes site |
| 3 | High | The speech service redirects the audio | Audio went to another server | `manifest.json` allows connections only to Gladia, Deepgram and Anthropic |
| 4 | High | Code in an extension page sends data out | Requests reached an outside server | The same allowlist, for every kind of request |
| 5 | High | The meeting page searches for words with `window.find()` | It could read the caption text | The caption box is `inert`, so pages cannot search or select it |
| 6 | Medium | A tampered page keeps changing the language | 16 paid sessions in 5 seconds | Five changes a minute from the caption box |
| 7 | Medium | Speech or a page title contains prompt tags | It broke out of the data block sent to Claude | Tags are neutralised, and the title is now inside the block |
| 8 | Medium | One caption contains a line break and "You:" | The export showed you saying something you did not | Captions are always one line, without text-reversing characters |
| 9 | Medium | Notes contain links, images, HTML or headings | The exported Markdown had a live tracking image and a forged task | Exported text is escaped |
| 10 | Medium | API keys on disk | Always stored unencrypted, with no choice | New setting to keep keys in memory only. Remembering is still the default. |
| 11 | Low | One 3 MB caption | Used a third of all transcript storage | 2,000 character limit |
| 12 | Low | A script on an unrelated tab changes captions | Changed the text size | Only the meeting tab's main page is listened to |

### Second round: the free speech services and the demo

| # | Severity | Attack | What happened | Fix |
| --- | --- | --- | --- | --- |
| 13 | High | Run the demo with a Gladia key, then read its browser profile | The key was saved in `demo/.profile`, which is kept between runs | The demo holds the key in memory only |
| 14 | Medium | Read Chrome's files after turning off "Remember my API keys" | The old key was still there, because Chrome's database only appends | The extension makes Chrome rewrite those files, whenever a key is changed, cleared or no longer remembered |
| 15 | Medium | Replace the Whisper download with another file | Nothing was checked | Every model file must match a SHA-256 checksum stored in the extension |
| 16 | Medium | Open the demo's web server from another device | It answered the whole network | The demo and the tests listen on this computer only |
| 17 | Low | Press Stop while a speech service never answers | Stop did not finish | Stop no longer waits for an unfinished connection |

Two attacks failed from the start: getting audio sent to Google when local recognition is missing, and breaking out of the data block in "Copy for Claude".

## What held from the start

- The page cannot read the caption box directly, or embed the side panel.
- Scripts on the meeting tab cannot read keys or transcripts.
- HTML in captions or notes is shown as text and never runs.
- Broken messages from the speech service do not stop captions.
- A burst of language changes collapses into one.

Also checked: `npm audit` reports no known vulnerabilities, the bundled Anthropic SDK rebuilds to an identical file, and it contains no `eval`. Dependency versions are now pinned. The extension is now disabled in Incognito, so a private meeting is never saved to the normal profile.

## Added with the free speech services

- With Chrome or Whisper, audio and transcripts stay on the computer. Chrome is always told to recognise speech locally, and captions do not start if it cannot.
- The extension may now also connect to `huggingface.co` and `*.hf.co`, only to download Whisper. The model version is fixed and checked.
- It may run WebAssembly, and one worker of its own. Ordinary `eval` stays blocked: the Whisper library contains one `new Function`, which Chrome refuses to run in this extension.

## What remains

These cannot be fixed inside the extension:

- **Someone with access to your computer account** can read remembered keys and saved transcripts. Turn off "Remember my API keys" (traces may survive in backups or on the disk itself, so replace a key you are worried about), delete old transcripts, and set spending limits on the keys.
- **Claude can still be misled by what people say.** Someone can simply claim "we all agreed to pay". Check notes before acting on them.
- **Gladia, Deepgram and Anthropic receive your content** if you choose to use them. Check their retention and training terms before confidential calls.
- **Capture continues on the meeting site after a call ends**, until you press Stop or leave the site.
- **Do not distribute it with your own keys inside.** Use a backend, as the README explains.

The caption box on the page is no longer visible to screen readers, as a side effect of fix 5. The side panel transcript is.

This covers the attacks listed, in one version of Chrome, against stand-in services. It is not an independent audit. Get one before selling this or using it for regulated data.
