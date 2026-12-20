# Meeting Captions

Free live captions and translation for Google Meet, Microsoft Teams and Zoom calls in Chrome. Speech is recognised on your own computer, so the meeting is not uploaded, and you need no account or API key. No bot joins the call.

**Use it now: https://meeting-captions.vercel.app**

![Live captions and Spanish translation beside a demo call](meeting-captions/store/screenshot-1-captions.png)

## Two ways to use it

| | Website | Chrome extension |
| --- | --- | --- |
| Install | Nothing | Load the folder in Chrome |
| Start | Choose the meeting's tab each time | One click in the meeting |
| Captions appear | On the page, or in a floating window | Over the meeting, and in a side panel |
| Meeting notes | Copy for Claude | Copy for Claude, or written in the extension with your own key |
| Optional paid speech services | No | Gladia, Deepgram |

Both need Chrome 139 or newer on a computer, and the meeting must be open in a Chrome tab. They cannot hear the Zoom or Teams desktop apps.

**Website:** open https://meeting-captions.vercel.app, press **Start captions**, choose the meeting's tab, and keep **Also share tab audio** on. Then press **Float captions** to keep the text in front of the meeting.

**Extension:** download this repository, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose `meeting-captions/extension`.

## Languages

- **Chrome recognition** (default) is fast and covers 20 languages and regional variants, one per meeting.
- **Whisper** adds Arabic and meetings in several languages. It downloads 564 MB once and needs a fast graphics card.

## Try it without a meeting

On Windows, with Node.js and Chrome installed:

```
cd meeting-captions
npm install
npm run demo
```

Two computer voices hold a short call and the extension captions it.

## More

- [Full guide](meeting-captions/README.md): setup, hosting the website, how it works, development
- [Privacy policy](meeting-captions/PRIVACY.md)
- [Security review](meeting-captions/SECURITY.md)

Many places require everyone's consent before a conversation is transcribed. Tell participants first.
