import { MongoClient } from "mongodb";
import { MongoCache } from "./MongoCache";

jest.mock("mongodb", () => ({ MongoClient: jest.fn() }));
jest.mock("../logger", () => ({ __esModule: true, default: {} }));

describe("MongoCache", () => {
  it.each([
    ["useNewUrlParser=true&useUnifiedTopology=true", ""],
    ["useNewUrlParser=true&retryWrites=false", "retryWrites=false"],
    ["tls=true&useunifiedtopology=true&w=1", "tls=true&w=1"],
    ["authSource=admin", "authSource=admin"],
  ])("connects with ?%s as ?%s", async (query, expected) => {
    const createIndex = jest.fn();
    jest.mocked(MongoClient).mockReturnValue({
      on: jest.fn(),
      connect: jest.fn(),
      db: () => ({ collection: () => ({ createIndex }) }),
    } as unknown as MongoClient);

    await new MongoCache({
      connectionUrl: `mongodb://h/db?${query}`,
    }).connect();

    expect(MongoClient).toHaveBeenLastCalledWith(`mongodb://h/db?${expected}`);
  });
});
