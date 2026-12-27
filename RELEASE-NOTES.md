# LightCore Bridge 1.73.162 / 2.20.294

Ask for familiar link confirmation inside the selected Extras sidebar so overlay mode stays open. Verify the existing creature before editing and ask before repairing a removed link marker.

# LightCore Bridge 1.73.161 / 2.20.293

Match the wand by its separate inventory name and wait for the native Show sidebar button when D&D Beyond collapses a selected card asynchronously.

# LightCore Bridge 1.73.160 / 2.20.292

Open the native sheet sidebar if D&D Beyond has collapsed it after the wand or familiar selection. Verify the named item or familiar before editing its fields.

# LightCore Bridge 1.73.159 / 2.20.291

- After a successful Magic Missile cast from a wand, use the matched inventory item's native charge controls and verify each charge. Return to the original sheet tab.
- Link an existing summoned familiar from its companion card without recasting. Verify the native link marker before saving the association.

# LightCore Bridge 1.73.158 / 2.20.290

- Keep combat associated with its owning Roll20 game or Foundry world, even when another tabletop tab also reports initiative.
- Treat Roll20 custom tracker entries as turns without mistaking a label for the player character.
- React to individual Roll20 tracker changes and retain polling as a fallback.
- The existing single-backup rule still governs rewinds. A rewind into an already-spent turn does not refresh it.

# LightCore Bridge 1.73.157 / 2.20.289

- Keep one active Hide effect, including when a sheet has older duplicate Stealth entries.
- Use the same damage and spell-feature processing for Magic Missile from Actions, the spell list, and an already-open spell pane.
- Use the stated casting time to determine the action cost and retire stale Cast listeners after an extension reload.
- Save Find Familiar's available spell rules and reopen the identified native Extra after link confirmation when necessary.

# LightCore Bridge 1.73.156 / 2.20.288

- Wait for D&D Beyond to load the Extras catalog before synchronizing a familiar. An existing native familiar of the same form can be offered for linking with confirmation.
- Magic Missile reads the wand’s charge count from the spell list and displays the selected casting level once.

# LightCore Bridge 1.73.155 / 2.20.287

- Casting from the sheet uses the selected spell row and any previously read spell data. Casting and opening spell details are separate actions.
- The damage controls on the D&D Beyond sheet and connected tabletop share one damage roll when they come from the same attack.

# LightCore Bridge 1.73.154 / 2.20.286

Find Familiar casting no longer depends on the wording of D&D Beyond’s source label. LightCore opens the familiar picker directly and leaves the details panel available for deliberate reading.

# LightCore Bridge 1.73.153 / 2.20.285

Find Familiar from Familiar Friend opens the familiar picker directly from the Actions casting chooser or the D&D Beyond Spells list. The selected slot or free use is recorded after the cast succeeds.

# LightCore Bridge 1.73.152 / 2.20.284

On the D&D Beyond character sheet, hover over LightCore and choose Workbench to open harvesting and crafting in a new tab. Workbench is also at the top of Quick settings.

# LightCore Bridge 1.73.151 / 2.20.283

- In LightCore Settings, open Heliana’s harvesting and crafting. Load the tables from your D&D Beyond copy of Part 1.
- Start with a recipe, your saved parts, or a defeated creature. See component requirements, select the harvest order, add helpers, and roll checks. Keep recovered components in My parts.
- Manufacturing, enchanting, forging and cooking show the required work time and checks. Read reference tables in the workbench and roll on tables with a complete die range.

# LightCore Bridge 1.73.150 / 2.20.282

Find Familiar shows separate temporary and permanent dismissal controls. A familiar in its pocket dimension keeps a dimmed, selectable Actions button and shows Reappear from pocket dimension with its 30 ft. range.

# LightCore Bridge 1.73.149 / 2.20.281

Open Actions > Manage to turn All Spells and Actions on or off for the current character. The switch also remains in LightCore Settings.

# LightCore Bridge 1.73.148 / 2.20.280

Magic Missile reads regular spell slots from the current D&D Beyond sheet while Actions stays open. An accepted cast requests one slot at the chosen level through the same D&D Beyond action used by its slot tracker.

# LightCore Bridge 1.73.147 / 2.20.279

Magic Missile resource warnings use direct Cast and Cancel buttons. If LightCore cannot read the chosen slot count, the prompt identifies which slot to mark manually.

# LightCore Bridge 1.73.146 / 2.20.278

Magic Missile slot casts from the Spells list or All Spells and Actions open missile allocation directly. If the native slot controls are available, LightCore spends the selected slot after a successful cast. If the controls are unavailable, LightCore keeps the current tab and offers an explicit choice to cast and mark the slot manually.

# LightCore Bridge 1.73.145 / 2.20.277

Magic Missile now recognizes the same casting source when D&D Beyond inserts a bullet between its labels in the spell sidebar. This applies to the native spell list and the combined Actions list.

# LightCore Bridge 1.73.144 / 2.20.276

Fixes the Magic Missile cast handoff when the Spells list and the sidebar format the source differently, or when the sidebar opens at the base level after an upcast was selected. The allocation dialog starts at the selected level and pays that slot once after a successful cast.

# LightCore Bridge 1.73.143 / 2.20.275

Player test build. Corrects the next-round refresh after New Turn is pressed during your tracked turn, including when no repeated tracker report arrives. Roll20, Foundry and TaleSpire use the same fix. This replaces withdrawn test build 142.

The new turn behavior has automated coverage only, not live VTT acceptance. Native familiar linking to Extras is not confirmed live. Shared session tracking, Discord turn relay and the End Turn button are not included. Discord peer rolls require service setup and enrollment, which are not ready. Roll20 and TaleSpire still have two-combatant and rapid-step direction limitations; New Turn remains the manual workaround. Update the TaleSpire companion and helper together to 1.1.6, keeping local-config.js.

# LightCore Bridge 1.73.142 / 2.20.274

This is a player test build, not a stable release. The new turn behavior has automated coverage only; live VTT acceptance is pending. Native familiar linking to Extras is not confirmed live. Shared session tracking, Discord turn relay and an End Turn button are not included. Existing Discord peer-roll functionality requires the session service and enrollment, which are not ready for this test.

Roll20 and TaleSpire cannot distinguish a rewind from an advance with two combatants. Multiple rapid steps or a rewind while the sheet is closed can also be ambiguous. Use New Turn when an actual turn needs a manual refresh. This release uses the existing identity and alarms permissions introduced by the integration candidate. TaleSpire users must update the companion and local helper together to 1.1.6, keeping the installed local-config.js pairing information. TaleSpire is not launched automatically.

When New Turn is used before the tabletop reaches your turn, the tracker adopts that manually started turn without another refresh or backup. Rollback consumes and removes the single backup, so a repeated update or sheet reload cannot restore it again. A backward move into your unfinished turn neither restores nor refreshes your economy. Roll20, Foundry and TaleSpire use the same shared functions. Custom Roll20 counters and changed initiative values are excluded from direction comparison.

Automated coverage includes each VTT path, manual-turn adoption, rollback, an intervening reaction, and advance again. Installed checks and independent review remain pending. Shared Discord session tracking follows separately.

# LightCore Bridge 1.73.141 / 2.20.273

Familiar test candidate. Interrupted native Add operations can be retried with explicit confirmation when no matching creature appears. If the creature already exists, retry links it instead of adding another. Companion cards show whether the native Extras update is pending or linked, and report a stale selection instead of silently ignoring it. Native synchronization diagnostics identify the stage without recording character data.

Turn economy uses one pre-refresh backup for manual turns, Roll20, Foundry and TaleSpire. When the GM rolls back before your turn, the backup restores your remaining economy. Reactions spend against that restored state, and advancing again backs it up before refreshing normally. Slots and HP are not restored. Saved combat stays inactive until confirmed by the tabletop or explicitly resumed.

Automated source tests cover the advance, rollback, reaction and advance-again sequence. Live installed acceptance and independent review of this combined candidate are still pending. Roll20 and TaleSpire do not supply a round or direction: a single-step rewind is inferred from an order with at least three identifiable combatants; two-entry orders and arbitrary jumps remain ambiguous. Discord turn relay belongs to the separate session-state integration.

# LightCore Bridge 1.73.140 / 2.20.272

Corrects the installed-test failures in the 139 familiar candidate. The native Extras update starts only after the accepted summon, familiar save and resource transaction finish. Confirming Link and update is treated as part of that workflow rather than an interruption. The native sidebar is identified from its visible creature heading rather than an injected body class.

Pending native Add and link writes are tracked so an interrupted update can be retried without adding another creature. A failed link save is reported before further edits. A rename saved before a link failure can be recovered by checking the existing marker. None of these recovery steps repeats the cast or its payment.

Saved familiars opens from Extras, Companions. Select a familiar, choose Summon selected familiar and Continue. The normal Find Familiar cast still determines success and resource payment. Update the TaleSpire companion and local helper together when required by the integration notes, preserving local-config.js. Reload the extension and refresh the sheet after updating.

# LightCore Bridge 1.73.139 / 2.20.271

Familiar integration candidate. From the character sheet Extras tab, open Companions, choose Saved familiars, select a profile and Summon selected familiar, then Continue. The normal Find Familiar casting choices remain in use. The picker starts with the saved name, form, creature type and appearance.

After an accepted cast and resource payment, LightCore adds the matching creature through D&D Beyond's native Extras controls, saves the familiar name and rolled maximum/current HP, and retains the native form's abilities. A linked resummon updates that record instead of adding another. An existing unlinked creature with the same name requires confirmation before linking; an ambiguous record is not overwritten. Keep the sheet on the familiar workflow until it finishes. If native synchronization fails, the summon stays saved and its card has Add or update in D&D Beyond Extras; do not cast again merely to repair the entry.

This candidate includes 137's empty/unknown spell-slot warning, and does not include 138's shared session-state implementation. Discord session sign-in uses identity and alarms permissions. TaleSpire companion 1.1.6 and the matching local helper must be updated together, preserving local-config.js. Refresh the sheet after reloading the extension.

# LightCore Bridge 1.73.136 / 2.20.268

Integration candidate. Carries the attack completion and Roll20 startup fixes, full Initiative totals, familiar and Magic Missile repairs, and the Heliana harvesting and crafting workshop.

The optional All spells and actions setting adds one row per available spell/source, a casting-level chooser with current slot counts, and standard combat actions. It is off by default for each character.

Discord session sign-in links a character sheet to its approved session. Only Discord-accepted public peer rolls appear on the sheet. Exact local Roll20 and Foundry receipts suppress matching relay cards. Private rolls stay outside the shared feed. Service setup and live two-player acceptance are required before using this integration.

TaleSpire receives completed results through the running local helper and companion 1.1.6. Rolling does not launch TaleSpire. Automatic delivery sends to available browser VTTs independently. Preserve the companion pairing configuration when updating.

# LightCore Bridge 1.73.135 / 2.20.267

Roll20’s turn-order monitor waits for the game editor and its campaign data. Campaign details do not start polling. A failure in an optional on-hit feature or temporary HP write no longer discards the completed damage summary. The new Heliana workshop is available from LightCore settings. It resolves ordered harvesting, crafting checks, and cooking checks using the book’s tables and supports local crafting drafts.

# LightCore Bridge 1.73.134 / 2.20.266

Attack test candidate built from 1.73.130. A completed attack keeps its manual damage control on the sheet even when VTT delivery succeeds. The damage stage does not infer the original action’s feature charge again. LightCore reports an incomplete damage stage and continues damage if target-note storage fails. Send rolls to is available in the sheet’s LightCore menu.

# LightCore Bridge 1.73.130 / 2.20.262

Carries the Initiative timeout delivery repair. TaleSpire companion 1.1.5 preserves decimal Initiative totals, including the full modifier and tiebreaker, through audience-preserving chat. Integer results retain native dice display. Update the companion separately, preserving local-config.js, then reload the extension and refresh the character sheet. No Initiative arithmetic or other checks change.

# LightCore Bridge 1.73.129

Browser build **2.20.261**. Candidate for installed testing; not published.

Initiative keeps its full accepted result when Digital Dice times out. The Game Log no longer releases an owned raw die after two seconds while the final Initiative result is still pending. The local fallback retains its correlation so the log can display that same accepted total, with the complete modifier and decimal tiebreaker, once the matching native context arrives. Original audience information is preserved. No attack, resource spend, turn reset or reroll is added by the Game Log update. Initiative arithmetic and its Jack of All Trades safeguards are unchanged.

Correlation is bounded to60 seconds. If no usable native context arrives in that window, the local result remains available; this is not a guarantee for arbitrarily late native messages. The underlying reason for a native-event timeout remains under investigation. This version also contains128's renamed Magic Missile and item-charge casting repair. Reload the extension and refresh the sheet after finishing any pending roll.

---

# LightCore Bridge 1.73.128

Browser build **2.20.260**. Candidate for installed testing; not published.

Magic Missile now recognizes its native rules independently of a player's custom display name and retains that name in the result. It handles current D&D Beyond spell-name elements and customization markers. Player Notes are not treated as rule identity. Casting through a spell list or sidebar uses the same missile allocation dialog. The source determines payment: spell slots for a prepared cast, item charges for an item cast, or the existing free-use control. Native charge buttons, including upcast charge rows, are recognized; choosing a higher item casting level spends the corresponding charges once and no spell slot. The dialog preserves arbitrary target splits.

127 was never installed or published and missed these real native shapes;128 supersedes it for testing. Neither126's optional layout nor central session-sync is included. Refresh the D&D Beyond sheet after reloading the extension. Isolated checks pass; native installed acceptance remains separate.

---

# LightCore Bridge 1.73.127

Browser build **2.20.259**. Private Magic Missile candidate; not published or installed-tested.

## Magic Missile: choose the slot and assign every missile

Before a LightCore Magic Missile cast, choose a spell slot level and the number of targets. Level 1 provides three missiles, plus one per slot level above 1. Enter any allocation you want, such as four missiles at one target and one at another. All on one target and Split evenly are optional shortcuts, not allocation rules. Each missile rolls its own d4 + 1; results show each target's damage subtotal and a combined total. Target labels do not write HP or override the DM's range, visibility or defense decisions. There is no attack roll or critical damage.

One successful slot-funded cast spends one slot of exactly the selected level. Cancel, stale character/turn/pane, failed delivery and duplicate dialog activation do not spend a slot. Empty or unknown slot counts ask Proceed/Cancel; proceeding in those cases requires manual payment verification and never claims a nonexistent slot was deducted. Native feature/free-use casts retain their use callback when available and do not spend a slot. If a free-use counter cannot be identified, the result asks you to check it manually. Do not also mark the slot by hand after a verified automatic payment.

This repair is isolated from published 125. The separate optional combined-list candidate 126 remains frozen and excluded. Existing familiar functionality is unchanged and its focused tests are rerun. This candidate recognizes the ordinary Magic Missile 1d4 + 1 per-missile formula; an unfamiliar native damage formula is reported instead of being silently replaced. Jim's Magic Missile is a different spell and is unchanged. Digital Dice, native Game Log and live VTT acceptance remain separate installed checks.

[Installation and update guide](https://lightcore-guide.nursing-research.workers.dev)

---

# LightCore Bridge 1.73.125

Browser build **2.20.257**. Easier installation and updates; gameplay JavaScript is unchanged from1.73.124.

## Start here

**[Installation and update guide](https://lightcore-bridge.lucono.chatgpt.site)**

**[Download LightCore Bridge](https://github.com/LuconoLeReis/LightCoreBridge/releases/latest/download/LightCore-Bridge.zip)**

The guide puts First-time install and Update instructions at the top, with a direct download button. New users create one permanent LightCore folder, save the ZIP there, extract into that same folder, then load LightCore in Chrome. Future updates use the same folder and the existing extension's Reload control.

## Simpler ZIP

The Chrome download is now named **LightCore-Bridge.zip** for every release. It contains the extension files directly, without the old enclosing WayBeyond20 folder. Extract into the folder Chrome should load. manifest.json must be directly inside that folder. The ZIP can stay beside the extracted files. INSTALL.html includes a local copy of the guide.

Existing users must keep the folder Chrome already loads, even if it has an older name. Extract the new ZIP contents there, replace the files, reload the existing extension, then refresh D&D Beyond/VTT tabs. Do not remove/reinstall the extension or rename its loaded folder; those operations can separate the installation from saved settings.

The public repository is now [LightCoreBridge](https://github.com/LuconoLeReis/LightCoreBridge). Existing WayBeyond20 repository URLs redirect to it. Installed paths, protocol identifiers and storage keys keep their existing identity.

## Validation and scope

The archive is checked against the committed Chrome build. A first extraction and an update extraction must leave manifest.json at the selected folder's root and preserve unrelated files. The landing page has desktop/mobile and keyboard checks; download links and old-repository redirects are verified. Gameplay bundles remain byte-identical to1.73.124. This release adds no new native gameplay acceptance; the124 verification limits still apply.

The TaleSpire companion remains1.1.4 and is updated separately. Experimental player authentication and central session-sync are not included.
