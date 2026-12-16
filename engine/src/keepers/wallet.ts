// The keepers' signing wallet. The key comes from the environment and is never logged; every transaction is simulated
// first, so a call that would revert costs nothing.
import { createWalletClient, http, type Abi, type Account, type PublicClient, type WalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { gasWithRoom, robinhoodChain } from "annum-sdk";
import { rpcUrls } from "../chain/client.js";

export interface Signer {
  address: `0x${string}`;
  /** Simulates, then sends. With `onlyIf`, sends only when the simulated return value passes it (null otherwise). */
  send(address: `0x${string}`, abi: Abi, functionName: string, args?: unknown[], opts?: { onlyIf?: (result: unknown) => boolean }): Promise<{ hash: `0x${string}`; ok: boolean; gasWei: bigint } | null>;
}

// Every keeper that signs with the same wallet takes turns: one transaction at a time per address, so two keepers
// sharing a key never race for the same nonce.
const queues = new Map<string, Promise<unknown>>();
function inTurn<T>(addr: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(addr) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  queues.set(addr, next.catch(() => {}));
  return next;
}

export function makeSigner(key: string, pub: PublicClient, url = rpcUrls()[0]!): Signer {
  const k = key.trim();
  return signerFor(privateKeyToAccount((k.startsWith("0x") ? k : `0x${k}`) as `0x${string}`), pub, url);
}

/** A local fork only: send from an account the local node holds unlocked (anvil's own), so no key is ever handled. */
export function makeLocalSigner(address: `0x${string}`, pub: PublicClient, url: string): Signer {
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(url)) throw new Error("an unlocked account is only for a local node");
  return signerFor({ address, type: "json-rpc" } as const, pub, url);
}

function signerFor(account: Account | { address: `0x${string}`; type: "json-rpc" }, pub: PublicClient, url: string): Signer {
  const wallet: WalletClient = createWalletClient({ chain: robinhoodChain, account: account as Account, transport: http(url, { timeout: 60_000 }) });
  return {
    address: account.address,
    send(address, abi, functionName, args = [], opts = {}) {
      return inTurn(account.address.toLowerCase(), async () => {
        const { request, result } = await pub.simulateContract({ address, abi, functionName, args, account } as never);
        if (opts.onlyIf && !opts.onlyIf(result)) return null;
        // An estimate is for this block only. In the second Morpho last accrued the market (a keeper's own
        // transaction just before, say) a call is cheaper than it is a second later, and a transaction sent with the
        // bare estimate then runs out of gas. So every send carries the estimate with room (gasWithRoom in the SDK).
        const gas = gasWithRoom(await pub.estimateContractGas({ address, abi, functionName, args, account } as never));
        let hash: `0x${string}`;
        try {
          hash = await wallet.writeContract({ ...(request as object), gas, nonce: await pub.getTransactionCount({ address: account.address, blockTag: "pending" }) } as never);
        } catch (e) {
          // a node behind the others can hand out a nonce already used: read it again once and retry
          if (!/nonce too low/i.test(String((e as Error)?.message))) throw e;
          await new Promise((r) => setTimeout(r, 3000));
          hash = await wallet.writeContract({ ...(request as object), gas, nonce: await pub.getTransactionCount({ address: account.address, blockTag: "pending" }) } as never);
        }
        const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
        if (r.status !== "success") throw new Error(`transaction ${hash} reverted`);
        return { hash, ok: r.status === "success", gasWei: r.gasUsed * r.effectiveGasPrice };
      });
    },
  };
}
