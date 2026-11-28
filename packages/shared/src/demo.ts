/**
 * The public demo login. Its credentials are deliberately public (they are shown on
 * the login page), so they are not secrets. `pnpm demo:seed` creates the account with
 * `users.is_demo` set, and the API refuses password, staff and new-shop changes for it.
 */
export const DEMO_ACCOUNT = {
  email: 'demo@example.com',
  password: 'dokanflow-demo',
  name: 'Nusrat Jahan',
  shopName: 'Rahman General Store',
  secondShopName: 'Rahman Mini Mart',
} as const;
