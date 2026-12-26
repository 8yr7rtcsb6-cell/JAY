/**
 * The Supabase project behind JAY's online accounts. The address and this key are made to be public: the key only lets
 * someone show with an email, Google or Apple who they are. Everything else goes through JAY's own server, which is
 * the function in `supabase/functions/jay`, and the database answers nobody but that.
 *
 * To use another project, see `docs/RUNNING_JAY.md`.
 */
const URL = 'https://bsakzfsusfpvetdfcwdv.supabase.co'
export const PROJECT = {
  url: URL,
  key: 'sb_publishable_PLhxRwa3L0zW_StHfDMNAg_lcRaKgkL',
  service: `${URL}/functions/v1/jay`
}
