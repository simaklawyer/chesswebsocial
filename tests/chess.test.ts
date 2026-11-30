import { describe, expect, it } from "vitest";
import { Chess } from "chess.js";

describe("chess.js integration", () => {
  it("starts from the standard position with 20 legal moves", () => {
    const game = new Chess();
    expect(game.moves()).toHaveLength(20);
    expect(game.turn()).toBe("w");
  });

  it("applies legal moves and switches the side to move", () => {
    const game = new Chess();
    game.move({ from: "e2", to: "e4" });
    game.move({ from: "e7", to: "e5" });
    expect(game.turn()).toBe("w");
    expect(game.history()).toEqual(["e4", "e5"]);
  });

  it("rejects illegal moves", () => {
    const game = new Chess();
    expect(() => game.move({ from: "e2", to: "e5" })).toThrow();
  });
});
