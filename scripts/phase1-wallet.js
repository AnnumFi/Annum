// A browser wallet for the local Principal and Yield setup (scripts/phase1-local.sh), for recording the real site in a
// headless browser. Inject it before the page loads (CDP: Page.addScriptToEvaluateOnNewDocument with this file's text).
// It is window.ethereum for anvil's account 3, which the local fork holds unlocked: every request goes to the fork at
// 127.0.0.1:8545 and nowhere else, and it holds no key. It also announces itself (EIP-6963) as "Local wallet", so the
// site's wallet picker lists it. Change ACCOUNT or RPC below to sign as another account or reach another port.
(() => {
  const RPC = "http://127.0.0.1:8545";
  const ACCOUNT = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(RPC)) throw new Error("the local wallet only talks to a local fork");
  let id = 0;
  const call = async (method, params) => {
    const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params: params ?? [] }) });
    const j = await r.json();
    if (j.error) throw Object.assign(new Error(j.error.message), { code: j.error.code, data: j.error.data });
    return j.result;
  };
  const listeners = {};
  const provider = {
    isLocalWallet: true,
    async request({ method, params }) {
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [ACCOUNT];
      if (method === "eth_chainId") return "0x1237";
      if (method === "net_version") return "4663";
      if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") return null;
      if (method === "wallet_getCapabilities") return {};
      if (method === "wallet_sendCalls" || method === "wallet_getCallsStatus") throw Object.assign(new Error("not supported"), { code: -32601 });
      if (method === "eth_sendTransaction") {
        const tx = { ...params[0], from: ACCOUNT };
        return call("eth_sendTransaction", [tx]);
      }
      return call(method, params);
    },
    on(ev, fn) { (listeners[ev] ||= []).push(fn); },
    removeListener(ev, fn) { listeners[ev] = (listeners[ev] || []).filter((f) => f !== fn); },
  };
  window.ethereum = provider;
  const icon = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#1b1b1b"/><circle cx="16" cy="16" r="6" fill="#f4f1ea"/></svg>');
  const info = { uuid: "5e1f0c4a-7b3d-4f8e-9a61-2c0a1b0c0d0e", name: "Local wallet", icon, rdns: "fun.annumfi.local" };
  const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }));
  window.addEventListener("eip6963:requestProvider", announce);
  announce();
})();
