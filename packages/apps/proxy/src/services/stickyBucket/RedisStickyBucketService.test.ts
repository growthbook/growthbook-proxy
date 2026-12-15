import { RedisStickyBucketService } from "./RedisStickyBucketService";

const doc = (variation: string) => ({
  attributeName: "id",
  attributeValue: "u1",
  assignments: { exp__0: variation },
});

describe("RedisStickyBucketService.onEvaluate", () => {
  it("does not requeue a failed write over a newer one", async () => {
    const store: Record<string, string> = {};
    let rejectFirst: (e: Error) => void = () => undefined;
    let calls = 0;
    const client = {
      set: jest.fn((key: string, value: string) => {
        calls++;
        if (calls === 1) {
          return new Promise((_, reject) => {
            rejectFirst = reject;
          });
        }
        store[key] = value;
        return Promise.resolve("OK");
      }),
    };
    const service = new RedisStickyBucketService();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (service as any).client = client;

    await service.saveAssignments(doc("0"));
    const flushA = service.onEvaluate();

    await service.saveAssignments(doc("1"));
    await service.onEvaluate();
    expect(JSON.parse(store["id||u1"]).assignments.exp__0).toBe("1");

    rejectFirst(new Error("OOM"));
    await flushA;

    await service.onEvaluate();
    expect(JSON.parse(store["id||u1"]).assignments.exp__0).toBe("1");
  });
});
