# Chrome Web Store submission

Copy each part into the matching field at https://chrome.google.com/webstore/devconsole

## Files to upload

| Field | File |
| --- | --- |
| Package | `dist/meeting-captions-1.0.0.zip` (make it with `npm run package`) |
| Store icon | `extension/icons/128.png` |
| Screenshots, 1280 × 800 | `store/screenshot-1-captions.png`, `store/screenshot-2-settings.png` |
| Small promo tile, 440 × 280 | `store/promo-small.png` |

## Store listing

**Category:** Communication (or Accessibility)

**Language:** English

**Description:**

> See what people say in your online meeting, as live captions, and translate it as they speak.
>
> It works in the browser tab of Google Meet, Microsoft Teams, Zoom and other sites. No bot joins the call.
>
> • Live captions on the meeting page and in a side panel
> • Live translation
> • Saved transcripts you can copy or download
> • Meeting notes: copy the transcript with ready-made instructions into Claude, or add your own Anthropic key
> • Your own microphone, if you want it, labelled "You"
>
> PRIVATE BY DEFAULT
> Speech recognition and translation run on your computer. There is no account and no tracking.
>
> CHOOSE HOW SPEECH IS RECOGNISED
> • Chrome's own recognition: fast, one language per meeting
> • Whisper: detects the language of each sentence, including Arabic. Needs a 564 MB download and a fast graphics card.
> • Gladia or Deepgram: online services that need your own key. Meeting audio is sent to the one you choose.
>
> GOOD TO KNOW
> • Needs Chrome 139 or newer on a computer. Languages are downloaded the first time you use them.
> • Captions contain mistakes, especially with noise, accents or several people talking at once. Do not rely on them where accuracy is critical.
> • It cannot hear the Zoom or Teams desktop apps. Join from the browser.
> • Many places require everyone's consent before a conversation is transcribed. Please tell participants.
>
> Not affiliated with Google, Microsoft, Zoom, Anthropic or OpenAI.

## Privacy practices

**Single purpose:**

> Shows live captions and translations of the audio in the meeting tab the user chooses, and keeps the transcript for the user.

**Permission reasons:**

| Permission | Reason |
| --- | --- |
| tabCapture | Gets the audio of the meeting tab to caption it. Starts only when the user presses Start. |
| offscreen | A service worker cannot process audio. The offscreen document captures it, plays it back so the user still hears the meeting, and runs speech recognition. |
| sidePanel | Shows the controls, transcript and notes next to the meeting. |
| storage | Keeps settings and transcripts on the user's computer. |
| activeTab | Gives access only to the tab where the user clicks the extension. No access to all websites is requested. |
| scripting | Puts the caption box on that meeting page. |

**Remote code:** No, I am not using remote code.

> All JavaScript and WebAssembly is in the package. The optional Whisper download contains only model data, from a fixed version that is checked against SHA-256 checksums.

**Data use.** Tick:

- **Personal communications**: captions of what is said in the meeting
- **Website content**: audio of the captioned tab, and its title
- **Authentication information**: API keys the user may enter

Then tick all three statements: data is not sold, not used for unrelated purposes, and not used for creditworthiness. They are true for this extension.

**Privacy policy:** the public web address of `PRIVACY.md`

## Test instructions for the reviewer

> No account or key is needed.
> 1. Open any page that plays clear English speech, such as a news video.
> 2. Click the extension's toolbar icon on that tab. The side panel opens.
> 3. Press "I understand", then "Start captions". The first time, Chrome downloads its English speech files. If asked, press Start again.
> 4. Captions appear on the page and in the side panel. Choose a language under "Translate to" for translations.
> 5. Press "Stop captions". The transcript stays in the side panel.

## Before pressing Submit

- [ ] Use it on one real call each in Meet, Teams and Zoom. The websites were tested, but not live calls.
- [ ] Put `PRIVACY.md` on a public web page.
- [ ] Register as a developer (one-time fee), turn on 2-step verification, and confirm the contact email. Parts of your developer details are shown publicly.
- [ ] Start with visibility **Unlisted** and a few testers, then change it to Public.

## Microsoft Edge

The same zip can be submitted at https://partner.microsoft.com/dashboard/microsoftedge. Test it in Edge first: open `edge://extensions`, turn on Developer mode, and use **Load unpacked**. Edge may not offer Chrome's on-device speech recognition. If it does not, Whisper has to be chosen in Settings.
