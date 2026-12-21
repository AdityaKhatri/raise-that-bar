# Push notifications

Status: built (2026-12-21), all four steps of §7 in one PR (asked for by the user: "do 2, 3 and 4 all of them in the same PR").

Asked for by the user: "notifications to log water if they haven't throughout the day, and 2 reminders at noon and at around 7–8 PM local time to remind them to log food. Notifications for comments also. For the protein logs specially, mention things they can eat to improve that. If those messages have Nepali food context that would be amazing. We just need to make sure those aren't too cheesy." Later, "refer from their previous logs if that is not too complicated" (§8).

Decided with the user (2026-12-21):
- Tone: friendly and short (tone "B"). English words, not Nepali ones ("cup", not "katori"; "afternoon snack", not "khaja"). Nepali dishes keep their names where English has none (dal, kwati, sekuwa, choila, sukuti).
- Water: one nudge at 2 pm when nothing is logged, one at 6 pm when under half the goal (§4.1).
- Protein ideas respect a diet the user picks (§5).
- Coach comments are shown in full on the lock screen.
- Settings: an "All notifications" switch over Water, Food and Comments (asked for mid-build: "show/hide all notifications, water reminders, comment notifications, food notifications").

Account mode only: legacy mode has no server to send from and never loads Firebase.

## 1. How it works

- **Firebase Cloud Messaging** (FCM, the `firebase/messaging` module of the `firebase` package already used) gets a push token per device. It is loaded lazily, in account mode only, like the rest of Firebase.
- **Our own service worker** receives the pushes: `getToken(messaging, { vapidKey, serviceWorkerRegistration })` takes the registration of `public/sw.js`. No `firebase-messaging-sw.js`, and no Firebase code in the service worker.
- **Cloud Functions send.** A trigger sends comment notifications (§6); one scheduled function sends reminders (§4).
- Messages are **data-only** (`data: { title, body, tag, open }`, all strings), so `sw.js` always draws them itself and they look the same on every platform.
- VAPID public key: `VITE_FIREBASE_VAPID_KEY` (public; `.env.local`, and a GitHub repo variable for CI).

### Where it works

- Android (Chrome, Edge, Firefox, Samsung Internet) and desktop browsers: yes.
- iPhone and iPad: iOS 16.4 or later, and only when the app was added to the Home Screen. In a Safari tab the Profile card explains how to add it (§3).

## 2. Data

`pushTargets/{uid}` (top level, one doc per user). Written only by Cloud Functions; the user reads their own (`allow read: if request.auth.uid == uid; allow write: if false`). Never synced to IndexedDB: the Profile card reads it on open.

```ts
{
  tokens: {                      // keyed by sha256(token), at most 10 (oldest lastSeenAt dropped)
    [hash: string]: { token: string, platform: string, addedAt: number, lastSeenAt: number }
  },
  timeZone: string,              // IANA, from the device that registered last ("Asia/Kathmandu")
  enabled: boolean,              // "All notifications": off silences every category on every device, keeping the switches below
  water: boolean,                // §4.1
  food: boolean,                 // §4.2
  comments: boolean,             // §6
  nextDueAt: number | null,      // ms; the next reminder slot in local time, for the scheduler's query; null with nothing to send
  sent: { [slot: string]: string },          // slot → local date it last went out (no double sends)
  commentBurst?: { count: number, authorName: string, since: number },  // §6
  updatedAt: number
}
```

A top-level collection (not under `users/{uid}`) keeps it out of the sync engine and lets the scheduler query due users without a collection-group index. Deleting a user deletes their `pushTargets` doc too.

**Diet** (§5): `diet?: 'veg' | 'egg' | 'nonveg' | null` on the body profile (`profile` / `bodyProfile/profile`), synced like the other fields. `isValidBodyProfile` in `firestore.rules`, `src/sync/stores.ts` and `ProfileRecord` list it.

### Callables (`functions/src/push/callables.ts`)

- `registerPushToken({ token, timeZone, platform })`: adds or refreshes the token, sets `timeZone`, creates the doc with everything on, recomputes `nextDueAt`.
- `unregisterPushToken({ token })`: removes it (sign-out, or "Turn off" on this device).
- `setPushSettings({ enabled?, water?, food?, comments? })`: the switches; recomputes `nextDueAt` (null while `enabled` is off or both reminder switches are).
- `sendTestPush()`: sends "Notifications are on" to every token of the caller, to check a device.

Tokens FCM reports as gone (`messaging/registration-token-not-registered`, `messaging/invalid-registration-token`) are removed on any send (`functions/src/push/send.ts`). The emulators have no FCM: sends are logged and counted.

## 3. Screens

**Profile → Notifications** (account mode, when the browser has `Notification` and `PushManager`):
- Off on this device: "Turn on notifications" asks for permission (only after this tap, never at launch), gets the token and registers it.
- iPhone or iPad in a Safari tab: "Add Raise That Bar to your Home Screen to get notifications" with the steps, instead of the button.
- Permission blocked: "Notifications are blocked for this site. Allow them in your browser's settings."
- On: **All notifications**, then **Water reminders**, **Food reminders** (each with its times, from `REMINDER_SLOTS` in `functions/src/shared/push.ts`) and **Comments from your coach** (only for clients of an org). With All off, the three are greyed and kept. Under Food (step 3): **Diet, for protein ideas**: Vegetarian / Vegetarian + eggs / Non-vegetarian. "Send a test" and "Turn off on this device".
- Code: `src/views/Profile/NotificationsCard.tsx`; device support and `#open=` parsing in `src/lib/push.ts` (no Firebase); tokens and callables in `src/access/push.ts` (lazy).
- Reminders that need a module the user doesn't have (nutrition) are hidden.

**On every app start** in account mode (`AccountSync`) with permission granted: `getToken`, and `registerPushToken` again when the token changed or was last sent over 7 days ago (keeps `timeZone` and `lastSeenAt` current). Sign-out calls `unregisterPushToken` and `deleteToken`.

**Opening a notification.** `data.open` says where to go: `nutrition/<date>` (Nutrition tab, that day), `session/<id>` (Today on the session's day, its details open), `today`. `sw.js` (`notificationclick`) focuses an open window and posts `{ type: 'open', open }`, or opens `/#open=<open>`; `main.tsx` reads `#open=` like `#invite=` and `App.tsx` starts on that view.

## 4. Reminders

One scheduled function, `pushReminders` (`functions/src/push/reminders.ts`), every 15 minutes (Nepal is UTC+5:45, so an hourly run would never land on 12:00 there). It reads `pushTargets` where `nextDueAt <= now` (up to 500 a run), takes each user's due slot (`dueSlot` in `functions/src/shared/push.ts`), marks it in `sent` and moves `nextDueAt` on *before* checking and sending, so a crash never sends twice. The copy is `functions/src/shared/pushCopy.ts` (pure, unit-tested in `src/lib/pushCopy.test.ts`).

| Slot | Local time | Category | Sent when |
|---|---|---|---|
| `food1` | 12:00 | food | no meal logged today |
| `water1` | 14:00 | water | no water logged today |
| `water2` | 18:00 | water | under half of today's goal |
| `food2` | 19:30 | food | see §4.2 |

"Today" is the local date in the user's `timeZone`, the same date the app writes on logs. A slot that comes due more than an hour late (an outage) is skipped. Never more than two water and two food reminders a day.

Nothing is sent while `enabled` is off. Skipped for users without write access or without the nutrition module (the same check as `canWrite` in the rules, layered over the org as `computeAccess` does).

Each check reads only what it needs: the profile and org (access, nutrients shown), today's `waterLogs` (`date == today`) or `foodLogs`, the body profile (water goal, diet), the active target (`targets`, latest `date <= today`), `bottles` for §4.1's second message, and the nutrition stats doc for §8. Pushes carry an FCM TTL of 2 hours, so a reminder never turns up late in the evening.

### 4.1 Water

The goal is `waterGoalFor(target, profile)`, as on the water card. Without a goal: only the 14:00 reminder (nothing logged), with no amounts in it.

**14:00, nothing logged today.** Copy pool:

| Title | Body |
|---|---|
| Had any water yet? | Nothing logged today. Your goal is {goal}. |
| No water logged today | Start with a glass now. {goal} to go. |
| Time for some water | You haven't logged any today. Tap a bottle when you drink. |
| Did you drink water this morning? | Log it now if you did. Your goal is {goal}. |

Without a goal, the bodies drop the goal: "Nothing logged today. Tap a bottle when you drink."

**18:00, under half of the goal.** Copy pool:

| Title | Body |
|---|---|
| {sofar} of {goal} so far | {bottlePlan} |
| {left} of water to go | {bottlePlan} |
| Water: {sofar} of {goal} | There's still time. {bottlePlan} |

`{bottlePlan}` uses the user's first bottle on the shelf (stored, not archived, lowest `order`; else the default 500 ml bottle), named "<size> <kind>" ("1 L bottle", "500 ml tumbler"), and `n = ceil(left / ml)`:
- n = 1: "One {bottle} gets you there."
- n = 2: "Your {bottle} now and another with dinner gets you there."
- n ≥ 3: "Your {bottle} now and another with dinner gets you most of the way." when two bottles make at least 60% of what's left, else "Keep your {bottle} nearby this evening."

Amounts read as on the water card: "750 ml", "1.5 L".

### 4.2 Food

Many users eat dal-bhat at 9–10 am, a snack in the afternoon and dinner at 7–9 pm, so the copy never says "lunch".

**12:00, no meal logged today.** Copy pool:

| Title | Body |
|---|---|
| What did you eat this morning? | Log it while you remember. A short description is enough. |
| Dal-bhat this morning? | Add it now. A short description is enough and the numbers come later. |
| Nothing logged today yet | Add your morning meal and tea while they're fresh. |
| Add what you've eaten so far | A few words per meal is enough. The estimate comes after. |

**19:30**, the first that applies:
1. **Protein short**: protein is visible to the user (`visibleNutrients`), a protein target is set, no meal today is pending, and today's protein is at least 10 g under the target. Message from §5.
2. **Meals waiting**: meals today are pending. Title "{n} meals waiting for an estimate" ("1 meal …"), body "Estimate them to see today's protein and calories."
3. **Nothing since 15:00**: no meal created after 15:00 local. Copy pool:

| Title | Body |
|---|---|
| Log the rest of today | Add your afternoon snack now and dinner after you eat. |
| Afternoon snack? | Add it now. Dinner can go in after you eat. |
| Catch up on today's food | A few words per meal is enough. The estimate comes after. |

Otherwise nothing is sent.

### 4.3 Writing rules

Short and plain. No exclamation marks, emoji or puns; no guilt ("you forgot", "don't break your streak"). Numbers rounded as the app shows them. Variants are picked by a hash of the user id and the date, so the same line doesn't come back two days running and two people don't get the same one on the same day.

## 5. Protein ideas

`gap = target − today's protein`, in grams. Message:

| Title | Body |
|---|---|
| {gap} g of protein to go | With dinner: {food1} or {food2}. |
| Protein: {eaten} of {target} g | Easy adds tonight: {food1} and {food2}. |
| A bit short on protein today | {Food1} with dinner would cover most of it. (only when food1 is at least 60% of the gap) |

The foods come from the list below, filtered by diet (`veg`: veg; `egg`: veg and egg; `nonveg`: all). Until the user picks a diet, `egg` applies. At a gap of 30 g or more, food1 is one of the 15 g+ foods; under 30 g, foods over gap + 5 g are left out. Picked by the same hash as §4.3, never the same two foods on consecutive days.

Written as "{portion} (~{g} g protein)": "2 boiled eggs (~12 g protein)".

| Food (as written) | Protein | Diet |
|---|---|---|
| 2 boiled eggs | ~12 g | egg |
| a 2-egg omelette | ~12 g | egg |
| a cup of curd | ~9 g | veg |
| a glass of milk | ~8 g | veg |
| an extra cup of thick dal | ~10 g | veg |
| a cup of chickpeas | ~14 g | veg |
| a cup of kidney beans | ~15 g | veg |
| a cup of kwati | ~10 g | veg |
| half a cup of roasted soybeans | ~16 g | veg |
| 100 g of paneer | ~18 g | veg |
| a handful of peanuts | ~7 g | veg |
| 100 g of chicken (sekuwa, choila or curry) | ~25 g | nonveg |
| 100 g of fish | ~20 g | nonveg |
| 100 g of mutton | ~25 g | nonveg |
| a handful of buff sukuti | ~15 g | nonveg |

Rounded estimates, in one list (`PROTEIN_FOODS` in `functions/src/shared/pushCopy.ts`). No beef and no pork. These are ideas, not advice: the app never says what someone should eat beyond this line.

## 6. Comments

`onDocumentCreated` on `users/{uid}/sessionComments/{id}` and `users/{uid}/nutritionComments/{id}`, when the client has `enabled` and `comments` on. Tombstones and edits send nothing. Comments only go from coach to client (clients read them, they don't reply), so coaches get no comment notifications.

| Comment on | Title | Body | Opens |
|---|---|---|---|
| A session | {coach} commented on {workout} | the text, cut to 160 characters | `session/<id>` |
| A day of eating | {coach} commented on {day} food | the text, cut to 160 characters | `nutrition/<date>` |

`{workout}` is the session's `workoutName` (one read); `{day}` is "today's", "yesterday's", the weekday ("Tuesday's") within the week, else "18 Dec". Shown in full on the lock screen (decided with the user).

**Bursts.** All comment notifications share the tag `comments`, so a new one replaces the last on the device. Within 10 minutes of the previous (`commentBurst.since`, counted in a transaction; `authorName: ''` marks more than one coach), the count goes up: "{coach} left {n} comments" (or "{n} new comments from your coaches" when the authors differ), body the newest text. TTL 3 days.

Comments send at any hour: coaches write them in the day, and reminders never fall outside 12:00–19:30. Revisit if that turns out wrong.

## 7. Build order

Built in one PR. Tests: the pure slot and copy logic in `src/lib/pushSchedule.test.ts` and `src/lib/pushCopy.test.ts`; rules, callables, the comment triggers and the reminder checks against emulator data in `tests/functions/push.test.ts` and `tests/functions/reminders.test.ts` (the emulators don't run schedules, so that test imports `runReminders` / `reminderFor` from `functions/lib`).
1. **Tokens and settings**: `pushTargets` and its rule, the callables, `sw.js` `push` and `notificationclick`, `#open=` links, the Profile card with "All notifications" and "Send a test", `VITE_FIREBASE_VAPID_KEY` (`.env.local`, and a GitHub repo variable read by `deploy.yml`).
2. **Comments**: `pushOnSessionComment`, `pushOnNutritionComment` (`functions/src/push/comments.ts`) and bursts.
3. **Reminders**: `diet` on the body profile (rules, `src/sync/stores.ts`, the Diet choice in the Profile card), `pushReminders`, the copy pools and foods. Access is `canLogNutrition` (`functions/src/push/access.ts`), mirroring `computeAccess`.
4. **The user's own foods** (§8).

Deploy order as usual: rules and functions before the app.

## 8. Ideas from the user's own logs

`statsOnFoodLog` already rebuilds a day's totals from that day's food logs. With them it stores the day's highest-protein meal as `top: { name, protein }` on the day's entry in `nutrition_<yyyy>` (`topProteinMeal` in `functions/src/shared/stats.ts`: estimated, named, at least 10 g). No extra reads, and a retried event gives the same result. The app does not read `top`. At 19:30, `usualMeals` keeps the meals that were a day's top at least twice in the 30 days before today, most often first, and the protein message prefers one that fits the gap:

> **38 g of protein to go** / Your usual eggs and curd (~21 g) would get you over halfway.

One read at send time (two in January, for last year's doc). Days logged before this shipped have no `top`, so the ideas start once a meal comes up twice. Later, perhaps: water could do the same ("you usually have 1.5 L by now"), which needs a water stats trigger first (water has none, §6.1 of `nutrition.md`).
