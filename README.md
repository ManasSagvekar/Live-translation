# Meeting Captions

Free live captions and translation for Google Meet, Microsoft Teams and Zoom calls in Chrome. Speech is recognised on your own computer, so the meeting is not uploaded. You need no account or API key, and no bot joins the call.

### [Open Meeting Captions](https://meeting-captions.vercel.app)

![The website captioning a demo call in English, with Spanish translation](meeting-captions/store/website.png)

## Use the website

You need Chrome 139 or newer on a computer. Nothing has to be installed.

1. Join your meeting in a Chrome tab. The Zoom and Teams desktop apps do not work.
2. Open https://meeting-captions.vercel.app in another tab. Choose the **Spoken language**, and a language under **Translate to** if you want translation.
3. Press **Start captions**, choose the meeting's tab, and keep **Also share tab audio** on. The first time, Chrome may download language files and ask you to press Start again.
4. Press **Float captions** to keep the text in front of your meeting.

Transcripts are saved only in your browser. You can copy, download or delete them. For meeting notes, press **Copy for Claude** and paste into https://claude.ai.

Many places require everyone's consent before a conversation is transcribed. Tell participants first.

## Or use the Chrome extension

![The extension showing captions over a demo call and in a side panel](meeting-captions/store/screenshot-1-captions.png)

1. On this page, choose **Code > Download ZIP**, and unpack it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `meeting-captions/extension` folder.

| | Website | Extension |
| --- | --- | --- |
| Install | Nothing | Load the folder in Chrome |
| Start | Choose the meeting's tab each time | Click the icon in the meeting, then Start |
| Captions appear | On the page, or in a floating window | Over the meeting, and in a side panel |
| Meeting notes | Copy for Claude | Copy for Claude, or written in the extension with your own Anthropic key |
| Paid speech services | None | Gladia or Deepgram, optional, with your own key. Audio then goes to that company. |

## Languages

| Recognition | Good for | Limits |
| --- | --- | --- |
| **Chrome** (default) | Words appear as they are spoken | One language per meeting. 20 languages and regional variants, no Arabic, no punctuation. |
| **Whisper** | Arabic, and meetings in several languages | Downloads 564 MB once, needs a fast graphics card, and captions arrive a few seconds late. |

## If something is wrong

| What you see | What to do |
| --- | --- |
| "That choice has no sound" | Press Start again, choose a Chrome tab rather than a window, and turn on **Also share tab audio**. |
| Captions are on, but no text appears | Check the **Spoken language**. If it is right, press **Stop captions** and start again. |
| Captions are nonsense | Another language is being spoken than the one chosen. Stop, change **Spoken language**, and start again. |
| Your own voice is missing | Turn on **Caption my microphone too** before you start. |

The [full guide](meeting-captions/README.md#if-something-is-wrong) covers problems with the extension.

## Status

Tested in Chrome on one Windows computer, with computer voices. Not yet tested in a live Meet, Teams or Zoom call, or in other browsers.

## For developers

```
cd meeting-captions
npm install
npm run demo        # two computer voices hold a call and the extension captions it (Windows)
npm run test:web    # tests the website in Chrome (Windows)
```

Every push to `main` updates the website.

- [Full guide](meeting-captions/README.md): how it works, hosting, testing, publishing
- [Privacy policy](meeting-captions/PRIVACY.md)
- [Security review](meeting-captions/SECURITY.md)
