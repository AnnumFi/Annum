// The keepers' signing wallet. The key comes from the environment and is never logged; every transaction is simulated
// first, so a call that would revert costs nothing.
import { createWalletClient, http, type Abi, type PublicClient, type WalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { robinhoodChain } from "annum-sdk";
import { rpcUrls } from "../chain/client.js";

export interface Signer {
  address: `0x${string}`;
  /** Simulates, then sends. With `onlyIf`, sends only when the simulated return value passes it (null otherwise). */
  send(address: `0x${string}`, abi: Abi, functionName: string, args?: unknown[], opts?: { onlyIf?: (result: unknown) => boolean }): Promise<{ hash: `0x${string}`; ok: boolean; gasWei: bigint } | null>;
}

export function makeSigner(key: string, pub: PublicClient, url = rpcUrls()[0]!): Signer {
  const k = key.trim();
  const account = privateKeyToAccount((k.startsWith("0x") ? k : `0x${k}`) as `0x${string}`);
  const wallet: WalletClient = createWalletClient({ chain: robinhoodChain, account, transport: http(url, { timeout: 60_000 }) });
  return {
    address: account.address,
    async send(address, abi, functionName, args = [], opts = {}) {
      const { request, result } = await pub.simulateContract({ address, abi, functionName, args, account } as never);
      if (opts.onlyIf && !opts.onlyIf(result)) return null;
      const hash = await wallet.writeContract(request as never);
      const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
      if (r.status !== "success") throw new Error(`transaction ${hash} reverted`);
      return { hash, ok: r.status === "success", gasWei: r.gasUsed * r.effectiveGasPrice };
    },
  };
}
