import { describe, expect, it } from "vitest";
import { checkStay, hasBlock } from "@/lib/rules";
import { at, ctx, stay } from "./helpers";

const codes = (w: { code: string }[]) => w.map((x) => x.code).sort();

describe("checkStay", () => {
  it("returns nothing for a clean stay", () => {
    expect(checkStay(stay(), ctx())).toEqual([]);
  });

  it("NO_ROOM when no room assigned", () => {
    const w = checkStay(stay({ roomId: null }), ctx({ room: null }));
    expect(codes(w)).toEqual(["NO_ROOM"]);
    expect(w[0].severity).toBe("warn");
  });

  it("ROOM_DOUBLE_BOOKED is only a warning: friends can share any room", () => {
    const other = stay({ arriveAt: at(24), departAt: at(72), label: "Alex & Sam" });
    const w = checkStay(stay(), ctx({ approvedStays: [other] }));
    expect(codes(w)).toContain("ROOM_DOUBLE_BOOKED");
    expect(hasBlock(w)).toBe(false);
    const msg = w.find((x) => x.code === "ROOM_DOUBLE_BOOKED")!;
    expect(msg.severity).toBe("warn");
    expect(msg.message).toMatch(/^Room shared with Alex & Sam \(.+–.+\)\.$/);
  });

  it("ROOM_OVER_CAPACITY sums every overlapping approved party in the room (any room, house too)", () => {
    const room = { id: 1, name: "Basement", sleeps: 2, dogFriendly: false };
    const w = checkStay(stay({ partySize: 3 }), ctx({ room, approvedStays: [stay({ id: 9, arriveAt: at(24), departAt: at(72), partySize: 1 })] }));
    const cap = w.find((x) => x.code === "ROOM_OVER_CAPACITY")!;
    expect(cap.severity).toBe("warn");
    expect(cap.message).toContain("Sleeps 2 — 4 people booked");
    expect(hasBlock(w)).toBe(false);
    // a party of 3 alone also exceeds a sleeps-2 room, and nothing blocks
    expect(hasBlock(checkStay(stay({ partySize: 6 }), ctx({ room })))).toBe(false);
  });

  it("does not double-book across different rooms or back-to-back boundaries", () => {
    const diffRoom = stay({ roomId: 2, arriveAt: at(0), departAt: at(48) });
    const touching = stay({ arriveAt: at(48), departAt: at(60) });
    const w = checkStay(stay(), ctx({ approvedStays: [diffRoom, touching] }));
    expect(codes(w)).not.toContain("ROOM_DOUBLE_BOOKED");
  });

  it("ignores the stay itself when re-checking", () => {
    const me = stay();
    expect(checkStay(me, ctx({ approvedStays: [me] }))).toEqual([]);
  });

  it("TIGHT_TURNOVER when previous guest leaves < buffer before arrival", () => {
    const prev = stay({ arriveAt: at(-48), departAt: at(-2) });
    const w = checkStay(stay(), ctx({ approvedStays: [prev] }));
    expect(codes(w)).toEqual(["TIGHT_TURNOVER"]);
  });

  it("TIGHT_TURNOVER when next guest arrives < buffer after departure", () => {
    const next = stay({ arriveAt: at(49), departAt: at(80) });
    expect(codes(checkStay(stay(), ctx({ approvedStays: [next] })))).toEqual(["TIGHT_TURNOVER"]);
  });

  it("no TIGHT_TURNOVER when gap >= buffer", () => {
    const prev = stay({ arriveAt: at(-48), departAt: at(-3) });
    expect(checkStay(stay(), ctx({ approvedStays: [prev] }))).toEqual([]);
  });

  it("ROOM_OVER_CAPACITY when party exceeds sleeps", () => {
    const w = checkStay(stay({ partySize: 2 }), ctx({ room: { id: 1, name: "Nook", sleeps: 1, dogFriendly: false } }));
    expect(codes(w)).toEqual(["ROOM_OVER_CAPACITY"]);
  });

  it("HOUSE_OVER_CAPACITY counts concurrent approved parties plus this one", () => {
    const crowd = [1, 2, 3, 4].map((i) => stay({ roomId: 10 + i, partySize: 2, arriveAt: at(10), departAt: at(30) }));
    const w = checkStay(stay({ partySize: 1 }), ctx({ approvedStays: crowd }));
    expect(codes(w)).toEqual(["HOUSE_OVER_CAPACITY"]);
  });

  it("HOUSE_OVER_CAPACITY uses instantaneous peak, not total overlap", () => {
    // 4 parties of 2 but sequential, never more than 2 at once
    const seq = [0, 1, 2, 3].map((i) => stay({ roomId: 20 + i, partySize: 2, arriveAt: at(i * 10), departAt: at(i * 10 + 10) }));
    const w = checkStay(stay({ partySize: 2, arriveAt: at(0), departAt: at(40) }), ctx({ approvedStays: seq }));
    expect(codes(w)).not.toContain("HOUSE_OVER_CAPACITY");
  });

  it("TOO_MANY_DOGS when overlapping dogs plus this exceed max", () => {
    const d1 = stay({ roomId: 2, bringingDog: true, dogCount: 2 });
    const w = checkStay(stay({ bringingDog: true, dogCount: 1 }), ctx({ approvedStays: [d1] }));
    expect(codes(w)).toContain("TOO_MANY_DOGS");
  });

  it("TOO_MANY_DOGS not raised for sequential dogs", () => {
    const d1 = stay({ roomId: 2, bringingDog: true, dogCount: 2, arriveAt: at(-100), departAt: at(-50) });
    expect(codes(checkStay(stay({ bringingDog: true, dogCount: 2 }), ctx({ approvedStays: [d1] })))).toEqual([]);
  });

  it("DOG_ROOM when bringing a dog to a non dog-friendly room", () => {
    const w = checkStay(
      stay({ bringingDog: true, dogCount: 1 }),
      ctx({ room: { id: 1, name: "Loft", sleeps: 2, dogFriendly: false } }),
    );
    expect(codes(w)).toEqual(["DOG_ROOM"]);
  });

  it("PET_ALLERGY when allergic guest overlaps a dog", () => {
    const dog = stay({ roomId: 2, bringingDog: true, dogCount: 1 });
    expect(codes(checkStay(stay({ petAllergy: true }), ctx({ approvedStays: [dog] })))).toEqual(["PET_ALLERGY"]);
  });

  it("PET_ALLERGY when dog arrives during an allergic guest's stay", () => {
    const allergic = stay({ roomId: 2, petAllergy: true });
    const w = checkStay(stay({ bringingDog: true, dogCount: 1 }), ctx({ approvedStays: [allergic] }));
    expect(codes(w)).toEqual(["PET_ALLERGY"]);
  });

  it("HOSTS_AWAY and HOSTS_NOT_HOSTING flag overlapping blocks", () => {
    const w = checkStay(
      stay(),
      ctx({
        availability: [
          { kind: "away", startAt: at(10), endAt: at(20) },
          { kind: "not_hosting", startAt: at(30), endAt: at(60) },
          { kind: "away", startAt: at(500), endAt: at(600) },
        ],
      }),
    );
    expect(codes(w)).toEqual(["HOSTS_AWAY", "HOSTS_NOT_HOSTING"]);
  });

  it("availability that ends exactly at arrival does not overlap", () => {
    const w = checkStay(stay(), ctx({ availability: [{ kind: "away", startAt: at(-20), endAt: at(0) }] }));
    expect(w).toEqual([]);
  });
});
