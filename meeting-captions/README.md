# Meeting Captions, Translation & Notes

A Chrome extension that captions Google Meet, Microsoft Teams and Zoom calls in the browser, translates them live, and writes meeting notes. No bot joins the call. It is free by default: speech recognition and translation run on your own computer, with no account or API key.

It cannot hear the native Zoom or Teams desktop apps. Join from the browser.

## Install

You need Chrome 139 or newer on a computer.

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose the `extension` folder (not the folder above it).
3. Click the puzzle icon in the toolbar and pin **Meeting Captions**.
4. Open your meeting, click the **Meeting Captions** icon, read the notice, choose your language under **Translate to**, and press **Start captions**. **Spoken language** starts on **Detect automatically**, which finds out what each person speaks. The first time, it downloads about 100 MB of detection files. When a language that is not on this computer yet is heard, the panel offers a **Download** button for it.

That is all you need. You can change the speech service in **Settings**:

| Service | Cost | Good for | Limits |
| --- | --- | --- | --- |
| **Chrome** (default) | Free, no key | Words appear as they are spoken. Detect automatically follows changes of language. | 20 languages, no Arabic. No punctuation. With Detect automatically, the first words after a change of language can take a moment. |
| **Whisper** | Free, no key | Arabic, and meetings in several languages | 564 MB download. Captions a few seconds late. Needs a fast graphics card. |
| Gladia | Key from https://app.gladia.io | Mixed languages on any computer | Audio goes to Gladia |
| Deepgram | Key from https://console.deepgram.com | Telling speakers apart | Audio goes to Deepgram. Translation needs an Anthropic key. |

With Chrome and Whisper, Chrome also translates for free on your computer.

**Meeting notes:** in the **Notes** tab, press **Copy for Claude (free)** and paste into https://claude.ai. With an Anthropic key from https://platform.claude.com in Settings, the notes are written inside the extension instead.

**Whisper and laptops with two graphics cards:** Chrome often uses the slower one. Settings measures the speed after the download. If a sentence takes more than about 3 seconds, open Windows **Settings > System > Display > Graphics**, choose Google Chrome, set it to **High performance**, and restart Chrome.

## The website version

Live at https://meeting-captions.vercel.app

The same free captions without installing anything. People open the page in Chrome 139 or newer, press **Start captions**, choose the meeting's tab and keep **Also share tab audio** on. **Float captions** keeps the text in front of the meeting. Everything still runs on the visitor's own computer; the host only delivers the page.

Compared with the extension, the meeting's tab has to be chosen each time, and there are no paid services and no Notes tab (use **Copy for Claude**).

**On phones** (Chrome on Android, Safari on iPhone) the page captions what the phone's microphone hears, because phones cannot capture another app's sound. Phone browsers cannot recognise speech on the device, so the audio goes to the phone's speech service, Google or Apple. The page says so and asks the visitor to agree before it starts. On a phone, the visitor chooses the spoken language, floating captions are not offered, and translation needs Chrome 161 or newer on Android. Phones were checked only by emulating them in Chrome on a computer (`npm run test:phone`).

Every push to `main` updates it. To put your own copy online for free with Vercel:

1. Sign in at https://vercel.com with GitHub, choose **Add New > Project**, and import this repository.
2. Set **Root Directory** to `meeting-captions`, the folder that contains `vercel.json`. Leave everything else as it is, because that file holds the build and security settings.
3. Press **Deploy**. Each later push to GitHub updates the site.

The site's `/privacy.html` can also be the privacy policy address for the Chrome Web Store.

Another host also works: run `npm run build:web`, upload `dist/web`, and copy the headers from `vercel.json`. It must use https.

## See it work without a meeting

```
npm install
npm run demo
```

Two computer voices hold a short call on your own computer, and the extension captions it in Chrome. It needs no account, camera, microphone or second person. It speaks aloud, takes about a minute (longer the first time, while languages download), ends with `DEMO PASSED` or `DEMO FAILED`, and closes by itself. It needs Windows, for the voices.

| Option | What it does |
| --- | --- |
| `npm run demo -- --keep` | Leaves the windows open until you close them |
| `npm run demo -- --quiet` | Nearly silent |
| `npm run demo -- --whisper` | Uses Whisper instead of Chrome's recognition |
| `npm run demo -- --check` | Hidden and nearly silent, for a quick pass or fail |

The speech recognition and translation are real. To use Gladia instead, run `$env:GLADIA_KEY = "your key"` in PowerShell first.

## Test it on a Google Meet call

You must be signed in to a Google account, and in an actual call. The address looks like `meet.google.com/abc-defg-hij`. The Google Workspace page about Meet is not a call. Public Jitsi rooms (meet.jit.si) do not start until a moderator logs in, so they do not work for automated tests.

1. Go to https://meet.google.com, start an instant meeting, and join it.
2. Join the same meeting from a phone, or a second computer, so there is someone to hear. Your own voice is not part of the tab's audio.
3. On the Meet tab, **click the Meeting Captions toolbar icon**. The side panel opens.
4. Press **Start captions**. The badge shows ON, and a caption box appears on the page.
5. Speak into the phone. Grey text is still changing. White text is final.
6. Check that you can still hear the meeting.
7. Choose a language under **Translate to**. New sentences show the original with the translation below it.
8. Press **Stop captions**, open **Notes**, and press **Generate meeting notes**.

You can also press Alt+Shift+C on the meeting tab to start and stop. Change the shortcut at `chrome://extensions/shortcuts`.

### If something is wrong

| What you see | Why, and what to do |
| --- | --- |
| "Chrome needs your permission for this tab" | Chrome allows capture only after you click the toolbar icon on that tab. Click it, then Start. |
| Captions are on, but none appear | Nobody but you is speaking, or the wrong spoken language is chosen. Otherwise stop and start again. |
| Captions are nonsense | Chrome is set to another language than the one being spoken. Stop, change **Spoken language**, and start again. |
| "This computer could not keep up" | Whisper is too slow here. See the note about graphics cards, or use Chrome. |
| "One more language has to be downloaded" | Chrome allows one download per click. Press Start again. |
| Captions stopped because the tab left the meeting site | This is deliberate, so other sites are never captured. Click the icon and start again. |
| Your own voice is missing | Turn on **Caption my microphone too**. |
| Cannot connect to Deepgram | Usually the API key. Browsers hide the exact reason. |
| Notes fail with "blocks requests sent from a browser" | Some Anthropic organizations forbid this. Use a key from another organization, or a backend. |

Errors from the recorder are at `chrome://extensions` → Meeting Captions → **offscreen/offscreen.html**.

## Design

Both the website and the extension share `extension/lib/ui.css`: a dark green background with slowly drifting green and yellow glows, under "liquid glass" panels. These are see-through surfaces made with `backdrop-filter: blur() saturate()`, with a lit top edge (inset shadows) and yellow glass buttons. Only the large panels blur, not each caption, so the effect stays light. The glows pause while captions run. People who turn on **Reduce transparency**, and browsers without blur, get solid panels. The caption box on the meeting page is glass too, so the video shows through it softly while the text stays readable.

## How Detect automatically works

Chrome's recognition on the computer listens for one language at a time, so a small Whisper model (`whisper-base`, 99 MB, files checked against fixed SHA-256 values) checks which language each sentence is in:

1. The audio is cut into sentences at pauses. Sentences shorter than 1.2 seconds are not judged.
2. If the model is at least 80% sure of a new language, the captions switch at once. If it is less sure, they switch after two sentences in a row agree.
3. On a switch, the last few seconds of audio are replayed into a recogniser for the new language, so the first sentence is not lost.
4. Captions are shown only once the audio they come from has been checked, so a sentence heard in the wrong language is dropped rather than shown as nonsense.
5. A language that is not downloaded yet is reported, with a button to download its speech and translation files.

In tests with recorded speakers, the model picked the right language about 84% of the time per sentence, in about half a second. When it was wrong, it was usually unsure, and the second rule caught that.

## How it works

```
Meeting tab ──tabCapture──▶ Offscreen document ─────────────▶ Chrome, Whisper,
                              │  plays the audio back            Gladia or Deepgram
                              │  resamples a copy to 16 kHz      │
                              ◀──────────── captions ────────────┘
                              ▼
                        Service worker ──▶ chrome.storage.local
                              │
                 ┌────────────┴────────────┐
            Side panel              Overlay on the page
                 │
                 └──▶ Claude (meeting notes)
```

```
extension/
  manifest.json
  background/background.js    Start, stop, live state, saving, message routing
  offscreen/
    audio.js                  Tab and mic capture, playback, PCM encoding
    pcm-worklet.js            Cuts the audio into 50 ms blocks
    session.js                Reconnects, timestamps, language and mic changes
    offscreen.js              Connects the parts above to the service worker
  providers/
    provider.js               The contract for a speech service
    chrome.js                 Chrome's own recognition, on this computer
    auto.js                   Detect automatically: Chrome's recognition, switched by a Whisper language check
    whisper.js, segmenter.js  Whisper, on this computer
    gladia.js, deepgram.js    Online services
    index.js                  List of providers
  lib/                        Settings, languages, transcript storage, export, Claude
  sidepanel/  content/  options/
  vendor/                     Anthropic SDK and the Whisper runtime, bundled because extensions cannot load remote code
```

**Permissions.** `tabCapture` and `offscreen` capture audio, `sidePanel` shows the panel, `storage` keeps settings and transcripts, and `activeTab` limits access to tabs where you click the icon. `scripting` is the one addition to the original brief: it puts the caption box on the meeting page without asking for permanent access to any website.

**Microphone.** It is a separate audio channel, so you are always labelled "You". It keeps listening when you mute yourself in the meeting, so turn it off in the panel if you want privacy. A second channel is billed as extra audio time.

**Adding a provider.** Implement the contract in `providers/provider.js`, add it to `providers/index.js`, then add its key to `lib/settings.js` and the settings page, and its address to `connect-src` in `manifest.json`.

## Publishing

[store/LISTING.md](store/LISTING.md) has the text for every field of the Chrome Web Store form, and a checklist. [PRIVACY.md](PRIVACY.md) is the privacy policy.

```
npm run package         # dist/meeting-captions-<version>.zip, ready to upload
npm run store-images    # store pictures, taken from the real extension
```

Raise `version` in `extension/manifest.json` for every update.

Never put your own API keys in the extension: anyone can extract them. To let people use an online service on your account, run a small backend, point `endpoints` in `lib/settings.js` at it, and add its address to `connect-src` in `manifest.json`.

Many places require everyone's consent before a conversation is transcribed. Tell participants.

[SECURITY.md](SECURITY.md) lists the attacks tried, the fixes, and the risks that remain.

## Development

```
npm install
npm run demo -- --check         # two-person call in real Chrome, about 35 s
npm test                        # logic, under a second
npm run test:e2e                # real Chrome against stand-in services, about 20 s
node test/e2e.mjs deepgram      # the same for Deepgram
npm run test:web                # the website in real Chrome with real speech, about a minute
npm run demo:languages          # Spanish, French, English and German speakers, about 3 minutes (DEBUG=1 shows each check)
npm run test:phone              # the website as an Android phone and an iPhone, with Chrome's online speech, about a minute
npm run test:security           # attacks it in real Chrome, about a minute
node test/shipped.mjs           # shipped version against the real services, with a made-up key
npm run build:vendor            # after upgrading a bundled library
```

The Chrome test uses a throwaway profile and plays a very quiet tone. Set `CHROME` if Chrome is not in the default Windows location.

`session.js`, `providers/` and `lib/claude.js` do not use Chrome extension APIs, so a later Electron or Tauri app can reuse them with its own audio source in place of `audio.js`.
