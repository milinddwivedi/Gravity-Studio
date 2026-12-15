# Interaction & UI State Audit

## 1. Mandatory Dynamic Chat Composer Criteria
- `data-testid="chat-composer"` must:
  - Start at compact single-line height (`44px`).
  - Automatically grow at 2, 5, and 10 lines (`h(10) > h(5) > h(2) >= h(1)`).
  - Cap at `maxHeight: 220px` and switch to internal vertical scrolling (`scrollHeight > clientHeight`) at 30 lines.
  - Shrink smoothly back down to `44px` when cleared.
  - Keep constant width across line expansions without jumping or hiding the bottom toolbar.

## 2. Interactive Controls State Checklist
Every button, chip, select, input, tab, modal, and card must cleanly support:
- Default, Hover, Focus-visible (`outline`/ring), Active/Selected (`secondary-container` or `primary`), Disabled (`opacity: 0.5`), Loading, and Error states.
- Keyboard support: `Enter`/`Space` activation, `Escape` dismissal on modals/popovers (`ModelPickerModal`, `SettingsModal`, `/` Slash Menu, `@` Mention Menu, `Skills` menu).
- Browser shortcuts when Web panel is active: `Ctrl+T`, `Ctrl+W`, `Ctrl+Tab`, `Ctrl+Shift+Tab`, `Ctrl+L`.

## 3. Layout Proportions & Contrast
- Left Navigation Rail (`76px`) + Left Drawer (`268px`) + Center Stage (`flex: 1, min-width: 420px`) + Resizer (`5px`) + Right Studio Panel (`450px` default, resizable `360px..720px`).
- Zero overlapping pills in center header (`Fast | Plan & Build | Max Team`, `Effort`, `Permission`, `Agent`, `Models`, `Export`).
- Zero horizontal clipping on the 6-tab right strip (`Team`, `Plan`, `Notes`, `Web`, `Files`, `Style`).
- Both Light and Dark modes (across all 4 Material 3 color seeds) must maintain clear text contrast on cards, buttons, and inputs.
