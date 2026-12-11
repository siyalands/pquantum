// The owner's admin view (pool status, "Open pool") is shown only to the deployer address of the bundled manifest.
// This is presentation, not access control: openPool() is permissionless on-chain and the page's code is in the
// public bundle. For any other visitor the route behaves exactly like an unknown route.

export const ADMIN_PATH = '/admin';

/** True only when a wallet is connected and its address equals the manifest's deployer for that chain. */
export function isAdminAddress(connected: string | undefined | null, deployer: string | undefined | null): boolean {
  if (!connected || !deployer) return false;
  if (!/^0x[0-9a-fA-F]{40}$/.test(connected) || !/^0x[0-9a-fA-F]{40}$/.test(deployer)) return false;
  return connected.toLowerCase() === deployer.toLowerCase();
}
