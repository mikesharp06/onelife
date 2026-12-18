# iOS Shortcuts

Log from the Home Screen, the Action button or Siri.

**How it works:** iOS opens Shortcut links in Safari, not in the OneLife Home Screen app, and the two keep separate storage (tested on the phone, Dec 2026). So Shortcuts **copy** an entry, and you tap **Save from Shortcut** in OneLife:

1. Run the Shortcut. It asks its question ("Minutes?") and copies the entry.
2. A notification says "Open OneLife to save".
3. Open OneLife and tap **Save from Shortcut** on Today. The first time, iOS asks to allow pasting.

The **Save from Shortcut** button is on by default (Settings → Tracking → Shortcut handoff). Each entry saves once, even if you tap twice.

## Build "Log workout" (about 2 minutes)

In the **Shortcuts** app, tap **+**, then add these actions in order:

1. **Choose from Menu**. Prompt: "Workout?". Items: `Walk`, `Run`, `Lift`, `Yoga`, `Bike`. (Leave the branches empty.)
2. **Ask for Input**. Type: Number. Prompt: "Minutes?".
3. **Text**: `log/workout?type=` then insert the **Menu Result** variable, then `&min=`, then the **Provided Input** variable, then `&ref=`, then **Current Date** (tap it → Date Format: ISO 8601).
4. **Copy to Clipboard** (input: the Text).
5. **Show Notification**: "Open OneLife to save".

Name it **Log workout**.

## More Shortcuts (same pattern: build Text → Copy to Clipboard → Show Notification)

| Shortcut | Text to build |
|---|---|
| Saw someone | Ask for Input (Text, "Who?") → `log/saw?name=<Provided Input>&ref=<Current Date>` |
| Called someone | Ask for Input (Text, "Who?") → `log/saw?name=<Provided Input>&kind=call&ref=<Current Date>` |
| Quick check-in | Choose from Menu "Mood?" (1–5) → `log/checkin?mood=<Menu Result>` |
| Hobby session | Choose from Menu (your hobbies) + Ask for Input (Number, "Minutes?") → `log/hobby?name=<Menu Result>&min=<Provided Input>&ref=<Current Date>` |
| Fun thing | Ask for Input (Text, "What?") → **URL Encode** → `log/fun?title=<URL Encoded Text>&ref=<Current Date>` |
| Note | **Dictate Text** → **URL Encode** → `log/note?text=<URL Encoded Text>&ref=<Current Date>` |
| One drink | `log/obs?metric=drinks&value=1&ref=<Current Date>` |

Use **URL Encode** before any free text (names with spaces work without it, but notes need it).

## Put them where your thumb is
- **Home Screen:** open the Shortcut → Share → **Add to Home Screen**.
- **Action button** (iPhone 15 Pro and later): Settings → Action Button → **Shortcut** → pick one.
- **Siri:** say the Shortcut's name, e.g. "Log workout".
- **Back Tap:** Settings → Accessibility → Touch → Back Tap → Double Tap → pick a Shortcut.

## Reference: all log formats

| Log | Text |
|---|---|
| Workout | `log/workout?type=Run&min=30&effort=3&note=...` |
| Saw someone | `log/saw?name=Alex,Sam&kind=in_person` (`kind`: `in_person`, `call`, `text`) |
| Fun thing | `log/fun?title=Trivia%20night&rating=5&kind=Outing` |
| Hobby | `log/hobby?name=Guitar&min=45` |
| Note | `log/note?text=Call%20the%20dentist` |
| Check-in | `log/checkin?mood=4&energy=3&stress=2` (any of the three) |
| Measurement | `log/obs?metric=drinks&value=1` (also `sleep_quality`, `weight`) |

`ref=<unique>` on any entry makes it save only once.

## If a link opens in Safari anyway
OneLife won't save it there. It shows **Copy for OneLife**: tap it, open the app, tap **Save from Shortcut**.

## Later: hands-free
Saving without opening the app needs a tiny encrypted inbox on the free Cloudflare Worker planned for Phase 2. That decision comes with Phase 2.
