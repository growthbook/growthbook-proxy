import { MongoClient } from "mongodb";
import { MongoCache } from "./MongoCache";

jest.mock("mongodb", () => ({ MongoClient: jest.fn() }));
jest.mock("../logger", () => ({ __esModule: true, default: {} }));

describe("MongoCache", () => {
  it.each([
    ["h/db?useNewUrlParser=true&useUnifiedTopology=true", "h/db?"],
    ["h/db?useNewUrlParser=true&retryWrites=false", "h/db?retryWrites=false"],
    ["h/db?tls=true&useunifiedtopology=true&w=1", "h/db?tls=true&w=1"],
    ["h/db?authSource=admin", "h/db?authSource=admin"],
    ["u:p&useUnifiedTopology=1@h/db?w=1", "u:p&useUnifiedTopology=1@h/db?w=1"],
  ])("connects to %s as %s", async (url, expected) => {
    const createIndex = jest.fn();
    jest.mocked(MongoClient).mockReturnValue({
      on: jest.fn(),
      connect: jest.fn(),
      db: () => ({ collection: () => ({ createIndex }) }),
    } as unknown as MongoClient);

    await new MongoCache({
      connectionUrl: `mongodb://${url}`,
    }).connect();

    expect(MongoClient).toHaveBeenLastCalledWith(`mongodb://${expected}`);
  });
});
