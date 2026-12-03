import { test } from "node:test";
import assert from "node:assert/strict";
import { copiesElsewhereNotice } from "./elsewhere.js";

// The shell's invoke, answering running_elsewhere with the given result.
function shell(result) {
  const calls = [];
  return {
    calls,
    invoke: async (command, args) => {
      calls.push({ command, args });
      if (result instanceof Error) throw result;
      return result;
    },
  };
}

const NOVAKEY = { slug: "novakey", name: "NovaKey" };

test("asks the shell for copies of the app running outside the launcher's install folder", async () => {
  const { calls, invoke } = shell([]);

  await copiesElsewhereNotice({ invoke, product: NOVAKEY });

  assert.deepEqual(calls, [{ command: "running_elsewhere", args: { productId: "novakey" } }]);
});

test("says nothing when no other copy of the app runs", async () => {
  assert.equal(await copiesElsewhereNotice({ invoke: shell([]).invoke, product: NOVAKEY }), null);
});

test("asks the user to quit a copy that runs from another folder, naming where it runs from", async () => {
  const notice = await copiesElsewhereNotice({
    invoke: shell(["C:\\Users\\ana\\Downloads\\NovaKey.exe"]).invoke,
    product: NOVAKEY,
  });

  assert.equal(
    notice,
    "NovaKey is also running from C:\\Users\\ana\\Downloads\\NovaKey.exe. Quit that copy, then press Launch to start the one Nova Suite installed.",
  );
});

test("names every other running copy", async () => {
  const notice = await copiesElsewhereNotice({
    invoke: shell(["/Users/ana/Downloads/NovaClipboard.app", "/Users/ana/Desktop/NovaClipboard.app"]).invoke,
    product: { slug: "novaclipboard", name: "NovaClipboard" },
  });

  assert.match(notice, /^NovaClipboard is also running from \/Users\/ana\/Downloads\/NovaClipboard\.app and \/Users\/ana\/Desktop\/NovaClipboard\.app\. Quit/);
});

test("says nothing, and logs, when the shell cannot tell or answers with something other than paths", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  for (const result of [new Error("cannot list processes"), null, "C:\\x.exe", [42], undefined]) {
    assert.equal(await copiesElsewhereNotice({ invoke: shell(result).invoke, product: NOVAKEY }), null, String(result));
  }
  assert.equal(logged.mock.callCount(), 1, "only the failed call is an error");
});
