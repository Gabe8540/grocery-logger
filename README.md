# Grocery Logger

A shared grocery list and shopping-trip log that runs in any browser. Nobody needs an account to use it.

**Live page:** https://gabe8540.github.io/grocery-logger/

## How it saves

- **Shared mode (Google Sheet):** When `config.js` has a Google Apps Script URL, everyone who opens the page sees and edits the same list. Changes appear for others within about 5 seconds. The list and every logged trip are stored in your Google Sheet.
- **On-device mode:** When `config.js` is empty, each person's list is saved only in their own browser.

## One-time Google Sheet setup

1. Go to [sheets.new](https://sheets.new) to make a new Google Sheet. Name it something like **Grocery Logger**.
2. In the Sheet, open **Extensions → Apps Script**.
3. Delete everything in the editor, paste in the whole contents of [`apps-script/Code.gs`](apps-script/Code.gs), and press the save icon.
4. Click **Deploy → New deployment**. Click the gear icon next to "Select type" and choose **Web app**.
   - **Execute as:** Me
   - **Who has access:** Anyone
5. Click **Deploy**, then **Authorize access**. Pick your Google account. If Google warns that the app isn't verified, tap **Advanced → Go to (project name) (unsafe)**. This is your own script, so it's safe to continue. Then tap **Allow**.
6. Copy the **Web app URL**. It ends in `/exec`.
7. Paste that URL into `config.js` between the quotes and commit the change.

The List, Trips and Categories tabs are created in the Sheet the first time the page connects.

### If you change the script later
Use **Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy**. That keeps the same URL. If you choose "New deployment" instead, you get a new URL and have to update `config.js`.

## Privacy note
Anyone who has the page link can add to and edit the shared list, so only share it with people you trust. They can't see or open the rest of your Google Drive. The script can only read and write this one Sheet.
