# Meeting Captions

Free live captions and translation for Google Meet, Microsoft Teams and Zoom calls in Chrome. It works out which language each person speaks and translates it into yours. Speech is recognised on your own computer, so the meeting is not uploaded. You need no account or API key, and no bot joins the call. It also works on Android phones and iPhones, with less privacy (see [On a phone](#on-a-phone)).

### [Open Meeting Captions](https://meeting-captions.vercel.app)

![The website, in its green liquid glass design, captioning a demo call in English with Spanish translation](meeting-captions/store/website.png)

The website and extension use a "liquid glass" look: see-through panels that blur the glowing background, with lit edges and yellow glass buttons. If you turn on **Reduce transparency** in your system settings, the panels are solid instead.

## Use the website

You need Chrome 139 or newer on a computer. Nothing has to be installed.

1. Join your meeting in a Chrome tab. The Zoom and Teams desktop apps do not work.
2. Open https://meeting-captions.vercel.app in another tab. Choose your language under **Translate to**. **Spoken language** is set to **Detect automatically**.
3. Press **Start captions**, choose the meeting's tab, and keep **Also share tab audio** on. The first time, the page downloads about 100 MB of language detection files.
4. When someone speaks a language that this computer has not downloaded yet, the page says so. Press its **Download** button. Captions in that language start once it is downloaded.
5. Press **Float captions** to keep the text in front of your meeting.
Transcripts are saved only in your browser. You can copy, download or delete them. For meeting notes, press **Copy for Claude** and paste into https://claude.ai.

Many places require everyone's consent before a conversation is transcribed. Tell participants first.

## On a phone

<img src="meeting-captions/store/phone.png" alt="The website on an iPhone-sized screen, captioning speech from the microphone" width="280" align="right" />

Open https://meeting-captions.vercel.app in Chrome on Android, or Safari on iPhone. Put the phone near the conversation, or near a computer playing the meeting, and press **Start captions**.

Phones work differently from computers:

- **The audio leaves your phone.** Phone browsers cannot recognise speech on the phone, so the sound goes to the phone's own speech service: Google on Android, Apple on iPhone. The page asks you to agree to this first.
- **Choose the spoken language.** Detect automatically works only on computers.
- **The phone listens through its microphone.** Phones cannot capture the sound of a meeting app.
- **Keep the page open, with the screen on.** The page tries to keep the screen awake, but captions stop if you switch apps or lock the phone.
- **Translation works only in Chrome 161 or newer on Android.** On other phones, the page shows captions without translation.

<br clear="right" />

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
| **Chrome, Detect automatically** (default) | Meetings where people speak different languages. Each sentence is checked, and captions switch when the language changes. | The first words after a change can take a moment, and very short replies may be missed. Each new language is downloaded once. 20 languages and regional variants, no Arabic, no punctuation. |
| **Chrome, one language** | Words appear as soon as they are spoken | Only the chosen language is captioned. |
| **Whisper** | Arabic, and meetings in several languages | Downloads 564 MB once, needs a fast graphics card, and captions arrive a few seconds late. |

## If something is wrong

| What you see | What to do |
| --- | --- |
| "That choice has no sound" | Press Start again, choose a Chrome tab rather than a window, and turn on **Also share tab audio**. |
| Captions are on, but no text appears | Check the **Spoken language**. If it is right, press **Stop captions** and start again. |
| Captions are nonsense | Another language is being spoken than the one chosen. Choose **Detect automatically**, or change **Spoken language**, and start again. |
| "German heard. It is not downloaded yet." | Press **Download German** (or the language shown). |
| On a phone, nothing appears | Allow the microphone for the site, check the internet connection, and keep the page open with the screen on. |
| Your own voice is missing | Turn on **Caption my microphone too** before you start. |

The [full guide](meeting-captions/README.md#if-something-is-wrong) covers problems with the extension.

## Status

Tested in Chrome on one Windows computer, with computer voices and recorded Spanish, French and German speakers. Phones were tested only by making Chrome on a computer behave like an Android phone and an iPhone. It has not yet been tested on a real phone, in Safari, or in a live Meet, Teams or Zoom call.

## For developers

```
cd meeting-captions
npm install
npm run demo        # two computer voices hold a call and the extension captions it (Windows)
npm run test:web    # tests the website in Chrome (Windows)
npm run demo:languages  # Spanish, French, English and German speakers; checks each is detected and translated
npm run test:phone  # the website as an Android phone and an iPhone see it (needs the internet)
```

Every push to `main` updates the website.

- [Full guide](meeting-captions/README.md): how it works, hosting, testing, publishing
- [Privacy policy](meeting-captions/PRIVACY.md)
- [Security review](meeting-captions/SECURITY.md)
