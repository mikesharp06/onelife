# iOS Shortcuts

OneLife understands log links. A Shortcut can build one and hand it to the app, so you can log from the Home Screen, the Action button or Siri.

App address: `https://mikesharp06.github.io/onelife/`

## Link format

| Log | Link (after the address) |
|---|---|
| Workout | `#/log/workout?type=Run&min=30&effort=3` |
| Saw someone | `#/log/saw?name=Alex&kind=in_person` (`kind`: `in_person`, `call`, `text`; several names: `name=Alex,Sam`) |
| Fun thing | `#/log/fun?title=Trivia%20night&rating=5` |
| Hobby | `#/log/hobby?name=Guitar&min=45` |
| Note | `#/log/note?text=Call%20the%20dentist` |
| Check-in | `#/log/checkin?mood=4&energy=3&stress=2` (any of the three) |
| Drinks | `#/log/obs?metric=drinks&value=1` |

Optional on any link: `ref=<something unique>`. A link with a `ref` is only ever logged once, even if it opens twice. In Shortcuts, use the **Current Date** variable formatted as ISO 8601.

## Which way to use

iOS may open Shortcut links in **Safari** instead of the OneLife Home Screen app. The two keep separate storage, so anything logged in Safari never reaches the app. Run the test at `#/shortcut-test` first (see below).

### A. Direct links (if the test shows links open in the app)
1. Shortcuts → **+** → Add Action → **Open URLs**.
2. URL: the address plus a link, e.g. `https://mikesharp06.github.io/onelife/#/log/workout?type=Walk&min=30`.
3. To be asked each time, insert an **Ask for Input** (Number) action before it, and put its result where `30` is.

### B. Handoff (works everywhere; use this if links open in Safari)
1. In OneLife: Settings → Tracking → **Shortcut handoff: On**. Today now shows a **Save from Shortcut** button.
2. Shortcuts → **+** → build the link as text with a **Text** action, e.g. `log/workout?type=Walk&min=` followed by an Ask for Input variable.
3. Add **Copy to Clipboard**.
4. Add **Show Notification**: "Open OneLife to save".
5. Run it, open OneLife and tap **Save from Shortcut** (iOS asks once to allow pasting).

## Ready-made Shortcuts to build

- **Log workout:** Choose from Menu (Walk, Run, Lift, Yoga, Bike) → Ask for Input "Minutes?" (Number) → link `log/workout?type=<Menu Result>&min=<Provided Input>`
- **Saw someone:** Ask for Input "Who?" (Text) → link `log/saw?name=<Provided Input>`
- **Quick check-in:** Choose from Menu "Mood?" (1–5) → link `log/checkin?mood=<Menu Result>`
- **Note:** Dictate Text → URL Encode → link `log/note?text=<Encoded Text>`

**Put them where your thumb is:**
- **Home Screen:** in the Shortcut, Share → Add to Home Screen.
- **Action button (iPhone 15 Pro and later):** Settings → Action Button → Shortcut → pick one.
- **Siri:** say the Shortcut's name, e.g. "Log workout".

## Shortcut test
Make a Shortcut with **Open URLs** → `https://mikesharp06.github.io/onelife/#/shortcut-test?ref=1` and run it. The page says whether it opened in **the Home Screen app** or **Safari**.
