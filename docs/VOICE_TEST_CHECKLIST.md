# Voice manual test checklist
Use Chrome or Edge on desktop or Android (they provide speech recognition; Firefox does not). Run `npm start`, sign in, open **Genie**. Voice recognition in Chrome sends audio to Google's service, so you need internet.

Automated checks (`e2e/voice.py`) use a fake speech engine. They prove the page logic, not your microphone.

| # | Do | Expect |
|---|---|---|
| 1 | Click **Speak**, allow the microphone, say "ek paneer pizza add kar do" | Text appears in the box; note says nothing is sent automatically |
| 2 | Fix a wrong word in the box, press **Ask Genie** | The edited text is sent |
| 3 | Click **Speak** and stay silent | "I did not hear anything" |
| 4 | Block the microphone for the site, click **Speak** | Permission message; typing still works |
| 5 | Choose हिन्दी, say "मुझे मूंगफली से एलर्जी है" | Devanagari text; then ask for food: peanut dishes must be refused |
| 6 | Say "Jain khana chahiye under 300" | Only Jain dishes in results |
| 7 | Tick **Read replies aloud**, ask "kya mere cart mein kuch hai" | Reply is spoken; **Silence** stops it |
| 8 | Ask to order something and let Genie preview | Summary is spoken and says to press Confirm on screen |
| 9 | Say "yes confirm" / "haan order kar do" | **No order is placed.** Only the Confirm button places it |
| 10 | Say "mera order kahan hai" (after an order) | Genie reports status via the tracking tool |
| 11 | Open the page in a browser without speech support | Speak button disabled with a notice |
Hinglish accuracy depends on the browser's recogniser; always check the text before sending.
