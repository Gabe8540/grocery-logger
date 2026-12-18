# Grocery Logger

A shared grocery list and shopping-trip log that runs in any browser. Nobody needs an account to use it.

**Live page:** https://gabe8540.github.io/grocery-logger/

## How it saves

- **Shared mode (Google Sheet):** When `config.js` has a Google Apps Script URL, everyone who opens the page and enters the shared passphrase sees and edits the same list. Changes appear for others within about 5 seconds. The list and every logged trip are stored in your Google Sheet.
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
7. Set the passphrase: in the Apps Script editor open **Project Settings** (gear icon) → **Script Properties** → **Add script property**. Property: `PASSPHRASE`. Value: a long random phrase (at least 5 random words). Press **Save script properties**. Until this is set, the script refuses every request.
8. In the editor, pick **setup** from the function dropdown at the top and press **Run** once. This creates the tabs and imports anything already in the inbox folder.
9. Send Claude the Web app URL (or paste it into `config.js` yourself). Never put the passphrase in `config.js` or anywhere in this repo.
10. Give the passphrase to the people who share the list. The page asks for it once and keeps it in that browser.

The List, Trips and Categories tabs are created in the Sheet the first time the page connects.

### If you change the script later
Use **Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy**. That keeps the same URL. If you choose "New deployment" instead, you get a new URL and have to update `config.js`.

## Privacy note
The page link and the Apps Script URL are public (the URL is in `config.js`). The passphrase is what protects the list: the script refuses any request that does not carry it. Anyone who has the passphrase can read and edit the shared list, so only give it to people you trust. To lock someone out, change `PASSPHRASE` in Script Properties; everyone then enters the new one. The passphrase is stored in plain text in each browser that unlocked the list. They can't see or open the rest of your Google Drive. When you authorize the script, Google will say it can access your Drive, because it needs that to read the inbox folder. The code only opens that one folder and this Sheet.

## Adding items through Claude (Google Drive inbox)
Claude adds things by putting small `.json` files in the **Grocery Logger Inbox** folder in your Google Drive. The Sheet's script checks that folder whenever the page is opened (at most every 20 seconds). It reads only `.json` files, adds what it finds to the Sheet and moves each file to the trash. A file that can't be read, or that has an entry without an `id` or `items`, stays in the folder (its valid entries are still added) and the reason shows in the Apps Script **Executions** log. No new grocery data goes into this public repo.
- `"type": "trip"` entries go to **History** as a logged trip, like one made from a receipt.
- `"type": "list"` entries go on the **shopping list**.

Each entry has a unique `id` and is only added once. The Sheet's **Imported** tab keeps track.

## How the Sheet is laid out
- **Trips:** each receipt is one bold row; click the **+** beside it to expand its items. Each item has **qty** (how many you bought), **type** (Pack, Single, Bag…) and **units** (how many are inside, e.g. 24). No prices are stored.
- **Categories:** a bold row per category with how many different items were bought in it, then one row per item with its **units** (qty × units, so a 24-pack counts as 24; items sold by the lb show in lb).
- **List:** the current shopping list.

After changing `Code.gs`, run **setup** once in the editor, then **Deploy → Manage deployments → Edit → New version**.
