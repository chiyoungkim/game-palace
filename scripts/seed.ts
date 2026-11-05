import "dotenv/config";
import { sql } from "drizzle-orm";
import { getDb, schema } from "../src/db";
import { ensureSettings } from "../src/lib/data";
import { syncCleaning } from "../src/lib/sync";
import { mondayOf } from "../src/lib/meals";
import { parseIngredients } from "../src/lib/ingredients";
import { dayKey, parseLocalInput, shiftDayKey } from "../src/lib/time";

async function main() {
  const force = process.argv.includes("--force");
  const db = await getDb();
  const existing = await db.select({ id: schema.users.id }).from(schema.users).limit(1);
  if (existing.length && !force) {
    console.log("Database already has data. Re-run with `npm run db:seed -- --force` to wipe and reseed.");
    return;
  }
  if (force) {
    await db.execute(
      sql`TRUNCATE chore_checklist_progress, bgg_refresh_runs, calendar_sync_log, calendar_outbox, calendar_event_links, calendar_connections, poll_votes, poll_invitees, poll_options, polls, app_errors, backups, grocery_items, grocery_lists, meal_plan_entries, recipes, guest_favorites, house_guide_sections, notifications, request_comments, event_rsvps, user_actions, game_requests, event_games, event_attendees, cleaning_tasks, stay_change_requests, stays, events, host_availability, linen_sets, supply_items, games, rooms, users, settings RESTART IDENTITY CASCADE`,
    );
  }

  const settings = await ensureSettings();
  const tz = settings.timezone;
  const today = dayKey(new Date(), tz);
  const at = (days: number, hhmm: string) => parseLocalInput(`${shiftDayKey(today, days)}T${hhmm}`, tz);

  const [chiyoung, fiancee] = await db
    .insert(schema.users)
    .values([
      { name: "Chiyoung", email: "chiyoung@example.com", role: "admin" },
      { name: "Fiancée", email: "fiancee@example.com", role: "admin" },
    ])
    .returning();
  await db.update(schema.users).set({ partnerUserId: fiancee.id }).where(sql`id = ${chiyoung.id}`);
  await db.update(schema.users).set({ partnerUserId: chiyoung.id }).where(sql`id = ${fiancee.id}`);

  const [alex, jordan, sam, riley, morgan] = await db
    .insert(schema.users)
    .values([
      { name: "Alex Rivera", email: "alex@example.com", phone: "555-0101" },
      { name: "Jordan Lee", email: "jordan@example.com", phone: "555-0102" },
      { name: "Sam Okafor", email: "sam@example.com", hasDog: true, dogNotes: "Biscuit, 40lb beagle mix, friendly, crate-trained" },
      { name: "Riley Chen", email: "riley@example.com", petAllergy: true, notes: "Severe cat/dog dander allergy" },
      { name: "Morgan Patel", email: "morgan@example.com", notes: "Vegetarian" },
      { name: "Casey Brooks", notes: "Family friend, no email on file (can't sign in)" },
    ])
    .returning();
  await db.update(schema.users).set({ partnerUserId: jordan.id }).where(sql`id = ${alex.id}`);
  await db.update(schema.users).set({ partnerUserId: alex.id }).where(sql`id = ${jordan.id}`);

  await db.insert(schema.houseGuideSections).values([
    { title: "Wi-Fi", body: "Network: **palace-guest**\n\nPassword is on the fridge.", sortOrder: 1, visibility: "everyone_signed_in" },
    { title: "Getting in", body: "Door code: **4821#**\n\nThe lockbox is by the side gate if the keypad is asleep.", sortOrder: 2, visibility: "staying_guests" },
    { title: "Parking", body: "- Driveway fits two cars\n- Street parking is free after 6pm", sortOrder: 3, visibility: "staying_guests" },
    { title: "House rules", body: "- Shoes off inside\n- Quiet after 11pm\n- Dogs stay off the furniture", sortOrder: 4, visibility: "everyone_signed_in" },
    { title: "Host notes", body: "Spare linens are in the hall closet. (Admins only.)", sortOrder: 5, visibility: "admins_only" },
  ]);

  const [den, loft, nook, garden, mias] = await db
    .insert(schema.rooms)
    .values([
      { name: "The Dragon's Den", sleeps: 2, bedDescription: "Queen bed", bathroom: "Private en-suite", dogFriendly: false, sortOrder: 1 },
      { name: "Library Loft", sleeps: 2, bedDescription: "Queen bed + reading nook", bathroom: "Shared hall bath", dogFriendly: false, sortOrder: 2 },
      { name: "Rogue's Nook", sleeps: 1, bedDescription: "Twin bed", bathroom: "Shared hall bath", dogFriendly: false, sortOrder: 3 },
      { name: "Garden Suite", sleeps: 3, bedDescription: "Queen + daybed", bathroom: "Private bath", dogFriendly: true, notes: "Ground floor, opens to the yard", sortOrder: 4 },
      { name: "Mia's apartment", kind: "external", locationLabel: "Mia's place", address: "412 Butler St, Pittsburgh, PA", hostContact: "Mia, 555-0142", link: "https://example.com/mias-place", sleeps: null, bedDescription: "Pull-out couch", sortOrder: 5 },
    ])
    .returning();

  const [wingspan, catan, codenames, pandemic, ttr, azul, dominion, cascadia, commander, mariokart] = await db
    .insert(schema.games)
    .values([
      { name: "Wingspan", kind: "board", minPlayers: 1, maxPlayers: 5, playTimeMinutes: 70, complexity: 2.44, tags: ["engine-building", "relaxing", "solo"], description: "Attract birds to your wildlife preserve. Gorgeous and calm.", location: "Living room, shelf 1" },
      { name: "Catan", kind: "board", minPlayers: 3, maxPlayers: 4, playTimeMinutes: 90, complexity: 2.32, tags: ["trading", "classic"], description: "Trade, build and settle the island.", location: "Living room, shelf 1" },
      { name: "Codenames", kind: "board", minPlayers: 4, maxPlayers: 8, playTimeMinutes: 20, complexity: 1, tags: ["party", "teams", "word"], description: "Two rival spymasters, one grid of words.", location: "Living room, shelf 2" },
      { name: "Pandemic", kind: "board", minPlayers: 2, maxPlayers: 4, playTimeMinutes: 45, complexity: 3, tags: ["co-op", "strategy"], description: "Race to cure four diseases together.", location: "Living room, shelf 2" },
      { name: "Ticket to Ride", kind: "board", minPlayers: 2, maxPlayers: 5, playTimeMinutes: 60, complexity: 2, tags: ["family", "route-building"], location: "Living room, shelf 2" },
      { name: "Azul", kind: "board", minPlayers: 2, maxPlayers: 4, playTimeMinutes: 40, complexity: 2, tags: ["abstract", "relaxing"], location: "Den, shelf 1", conditionNotes: "Box corner dented" },
      { name: "Dominion", kind: "board", minPlayers: 2, maxPlayers: 4, playTimeMinutes: 30, complexity: 3, tags: ["deck-building", "strategy"], location: "Den, shelf 1" },
      { name: "Cascadia", kind: "board", minPlayers: 1, maxPlayers: 4, playTimeMinutes: 45, complexity: 2, tags: ["puzzle", "relaxing", "solo"], location: "Den, shelf 1" },
      { name: "Commander: Dragon's Hoard", kind: "mtg_deck", minPlayers: 3, maxPlayers: 4, playTimeMinutes: 120, complexity: 4, tags: ["magic", "multiplayer"], description: "Precon-plus Commander deck, lends well to new players.", location: "Game cabinet" },
      { name: "Mario Kart 8", kind: "video", minPlayers: 1, maxPlayers: 4, playTimeMinutes: 30, complexity: 1, tags: ["party", "video"], location: "TV console" },
    ])
    .returning();

  // Expansions stacked behind their base games
  await db.insert(schema.games).values([
    { name: "Wingspan: European Expansion", kind: "board", isExpansion: true, parentGameId: wingspan.id, minPlayers: 1, maxPlayers: 5, playTimeMinutes: 70, complexity: 3, tags: ["engine-building"], location: "Living room, shelf 1" },
    { name: "Wingspan: Oceania Expansion", kind: "board", isExpansion: true, parentGameId: wingspan.id, minPlayers: 1, maxPlayers: 5, playTimeMinutes: 70, complexity: 3, tags: ["engine-building"], location: "Living room, shelf 1" },
    { name: "Catan: Seafarers", kind: "board", isExpansion: true, parentGameId: catan.id, minPlayers: 3, maxPlayers: 6, playTimeMinutes: 120, complexity: 3, tags: ["trading"], location: "Living room, shelf 1" },
    { name: "Codenames: Duet Pack", kind: "board", isExpansion: true, parentGameId: codenames.id, minPlayers: 4, maxPlayers: 10, playTimeMinutes: 20, complexity: 1, tags: ["party"], location: "Living room, shelf 2" },
  ]);

  const stayRows = await db
    .insert(schema.stays)
    .values([
      // here now: Alex & Jordan in the Loft
      { guestId: alex.id, partnerGuestId: jordan.id, roomId: loft.id, arriveAt: at(-2, "15:00"), departAt: at(2, "11:00"), status: "approved", decidedAt: new Date(), guestNotes: "Excited for Wingspan!", source: "host" },
      // tight turnover: Morgan arrives 2h after Alex & Jordan leave the Loft
      { guestId: morgan.id, roomId: loft.id, arriveAt: at(2, "13:00"), departAt: at(4, "11:00"), status: "approved", decidedAt: new Date(), visibility: "private", dietaryNotes: "Vegetarian", source: "host" },
      // Sam + dog in the dog-friendly Garden Suite
      { guestId: sam.id, roomId: garden.id, arriveAt: at(3, "17:00"), departAt: at(5, "11:00"), status: "approved", decidedAt: new Date(), bringingDog: true, dogCount: 1, pickupNeeded: true, pickupDetails: "Train station 4:45pm", source: "host" },
      // Requested: pet-allergic Riley overlaps Sam's dog
      { guestId: riley.id, roomId: nook.id, arriveAt: at(4, "15:00"), departAt: at(7, "11:00"), status: "requested", guestNotes: "Can't wait! Please keep dogs out of my room.", source: "host" },
      // Elsewhere: Riley stays at Mia's place (external; not in the house)
      { guestId: riley.id, roomId: mias.id, arriveAt: at(1, "16:00"), departAt: at(3, "11:00"), status: "approved", decidedAt: new Date(), source: "host" },
      // Requested far-future, no room yet
      { guestId: sam.id, arriveAt: at(21, "16:00"), departAt: at(23, "12:00"), status: "requested", bringingDog: true, dogCount: 1, source: "host" },
    ])
    .returning();
  // everyone on each stay (primary first); the partner on the first stay is a second person
  await db.insert(schema.stayGuests).values(
    stayRows.flatMap((s) => [
      { stayId: s.id, userId: s.guestId, isPrimary: true, sortOrder: 0 },
      ...(s.partnerGuestId ? [{ stayId: s.id, userId: s.partnerGuestId, isPrimary: false, sortOrder: 1 }] : []),
    ]),
  );

  const eventRows = await db
    .insert(schema.events)
    .values([
      { title: "D&D one-shot: The Sunken Vault", kind: "dnd", startAt: at(4, "18:00"), endAt: at(4, "23:00"), expectedHeadcount: 6, description: "Level 3 one-shot, pizza provided.", status: "confirmed", visibility: "public" },
      { title: "Wingspan afternoon", kind: "activity", startAt: at(1, "14:00"), endAt: at(1, "17:00"), expectedHeadcount: 4, description: "Casual afternoon with tea.", status: "confirmed", visibility: "public" },
      { title: "Weekly game night", kind: "game_night", startAt: at(2, "19:00"), endAt: at(2, "23:00"), expectedHeadcount: 6, description: "Weekly board games and snacks.", status: "confirmed", visibility: "public", recurrence: "weekly" },
    ])
    .returning();
  await db.insert(schema.eventGames).values([{ eventId: eventRows[1].id, gameId: wingspan.id }, { eventId: eventRows[1].id, gameId: cascadia.id }]);

  // A handful of example chores (development seed only; never created by migrations or in production paths).
  const sampleChores = await db
    .insert(schema.chores)
    .values([
      { title: "Take out recycling", area: "Kitchen", category: "cleaning", scheduleType: "fixed", recurrence: "weekly", weekdays: [2], estimatedMinutes: 10, assigneeUserId: chiyoung.id },
      { title: "Vacuum the game room", area: "Game room", category: "cleaning", scheduleType: "fixed", recurrence: "weekly", weekdays: [6], estimatedMinutes: 25, avoidWhenGuests: true },
      { title: "Replace HVAC filter", area: "Basement", category: "maintenance", scheduleType: "after_completion", intervalCount: 90, intervalUnit: "days", estimatedMinutes: 15, assigneeUserId: fiancee.id, notes: "20x25x1" },
      { title: "Clean gutters", area: "Yard", category: "seasonal", scheduleType: "fixed", recurrence: "yearly", monthOfYear: 11, dayOfMonth: 15, activeMonths: [10, 11], estimatedMinutes: 120 },
      { title: "Deep-clean the oven", area: "Kitchen", category: "cleaning", scheduleType: "one_off", dueDate: shiftDayKey(today, 5), estimatedMinutes: 45 },
    ])
    .returning();
  await db.insert(schema.choreCompletions).values({ choreId: sampleChores[2].id, doneAt: at(-100, "10:00"), doneByUserId: fiancee.id, cost: "18.50", note: "Bought a 2-pack" });

  await db.insert(schema.hostAvailability).values({ kind: "away", startAt: at(10, "00:00"), endAt: at(13, "00:00"), note: "Wedding venue visit" });

  await db.insert(schema.gameRequests).values([
    { gameId: codenames.id, requestedById: alex.id, kind: "suggest", note: "Great for the group on Saturday", status: "pending" },
    { gameId: catan.id, requestedById: morgan.id, kind: "reserve", forDate: shiftDayKey(today, 3), status: "approved" },
    { gameId: pandemic.id, requestedById: sam.id, kind: "reserve", forDate: shiftDayKey(today, 4), status: "pending", note: "Co-op night" },
  ]);
  void ttr; void azul; void dominion; void commander; void mariokart;

  await db.insert(schema.supplyItems).values([
    { name: "Bath towels", category: "linens", quantity: 6, unit: "towels", lowThreshold: 6, location: "Hall closet" },
    { name: "Hand towels", category: "linens", quantity: 10, unit: "towels", lowThreshold: 4, location: "Hall closet" },
    { name: "Shampoo (travel)", category: "toiletries", quantity: 3, unit: "bottles", lowThreshold: 4, location: "Bathroom drawer" },
    { name: "Toilet paper", category: "toiletries", quantity: 14, unit: "rolls", lowThreshold: 6, location: "Hall closet" },
    { name: "All-purpose spray", category: "cleaning", quantity: 2, unit: "bottles", lowThreshold: 1, location: "Under kitchen sink" },
    { name: "Trash bags", category: "cleaning", quantity: 30, unit: "bags", lowThreshold: 10, location: "Pantry" },
    { name: "Coffee beans", category: "kitchen", quantity: 1, unit: "bags", lowThreshold: 1, location: "Pantry" },
    { name: "Snack stash", category: "kitchen", quantity: 8, unit: "items", lowThreshold: 3, location: "Game room cabinet" },
  ]);

  await db.insert(schema.linenSets).values([
    { name: "Queen set — grey", fitsRoomId: den.id, status: "clean" },
    { name: "Queen set — navy", fitsRoomId: loft.id, status: "in_use" },
    { name: "Twin set — white", fitsRoomId: nook.id, status: "clean" },
    { name: "Queen set — sage", fitsRoomId: garden.id, status: "dirty", notes: "Wash on gentle" },
  ]);

  // Admin-only guest favorites and notes
  await db.insert(schema.guestFavorites).values([
    { userId: alex.id, category: "drink", item: "LaCroix", notes: "lime" },
    { userId: alex.id, category: "snack", item: "Takis" },
    { userId: jordan.id, category: "drink", item: "Oat milk" },
    { userId: morgan.id, category: "food", item: "Hummus", notes: "vegetarian" },
    { userId: sam.id, category: "snack", item: "Dog treats", notes: "for the dog" },
  ]);
  await db.update(schema.users).set({ adminNotes: "Loves board game nights. Allergic to cats? Check before they visit." }).where(sql`${schema.users.id} = ${alex.id}`);

  // Kitchen: recipes and a meal plan for this week
  const recipeSeed = [
    { name: "Tacos", servings: 4, text: "1 lb ground beef\n8 corn tortillas\n1 cup shredded cheese\n2 tomatoes\n1 head lettuce\n1 packet taco seasoning", instructions: "Brown the beef with the seasoning. **Serve** with toppings." },
    { name: "Veggie chili", servings: 6, text: "2 cans black beans\n1 can diced tomatoes\n1 onion\n2 cloves garlic\n1 tbsp chili powder\nsalt", instructions: "Simmer everything for 30 minutes." },
    { name: "Pancake breakfast", servings: 4, text: "2 cups flour\n2 eggs\n1 1/2 cups milk\n1 tbsp butter\nmaple syrup", instructions: "Whisk, rest, griddle." },
  ];
  const recs = await db.insert(schema.recipes).values(recipeSeed.map((r) => ({ name: r.name, servings: r.servings, ingredients: parseIngredients(r.text), instructions: r.instructions, tags: [] }))).returning();
  const wk = mondayOf(today);
  await db.insert(schema.mealPlanEntries).values([
    { date: wk, slot: "dinner", recipeId: recs[0].id },
    { date: shiftDayKey(wk, 1), slot: "dinner", recipeId: recs[1].id },
    { date: shiftDayKey(wk, 2), slot: "breakfast", recipeId: recs[2].id },
    { date: shiftDayKey(wk, 3), slot: "dinner", freeText: "Pizza night (takeout)" },
    { date: shiftDayKey(wk, 4), slot: "dinner", recipeId: recs[0].id, servings: 8, notes: "Game night crowd" },
  ]);

  // A poll to vote on
  const [adminUser] = await db.select().from(schema.users).where(sql`${schema.users.role} = 'admin'`).limit(1);
  const [poll] = await db.insert(schema.polls).values({ title: "D&D campaign start", description: "Which Saturday works for the first session?", kind: "dates", eventKind: "dnd", createdById: adminUser?.id ?? null, deadline: at(6, "12:00"), locationNote: "Game room" }).returning();
  const pollOpts = await db.insert(schema.pollOptions).values([8, 15, 22].map((d, i) => ({ pollId: poll.id, startAt: at(d, "19:00"), endAt: at(d, "22:00"), sortOrder: i }))).returning();
  await db.insert(schema.pollVotes).values([
    { pollId: poll.id, optionId: pollOpts[0].id, userId: morgan.id, answer: "yes" as const },
    { pollId: poll.id, optionId: pollOpts[1].id, userId: morgan.id, answer: "if_need_be" as const },
    { pollId: poll.id, optionId: pollOpts[1].id, userId: sam.id, answer: "yes" as const },
  ]);

  const res = await syncCleaning();
  console.log(`Seeded. Cleaning sync: +${res.inserted} tasks.`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
