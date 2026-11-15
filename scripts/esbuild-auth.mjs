// @supabase/auth-js does not declare itself side-effect free, so esbuild would keep it in
// offline builds even when nothing calls it. Marking it lets those builds drop it entirely.
export const authTreeShaking = {
  name: 'auth-tree-shaking',
  setup(builder) {
    builder.onResolve({ filter: /^@supabase\/auth-js$/ }, async args => {
      if (args.pluginData === 'auth-tree-shaking') return undefined;
      const resolved = await builder.resolve(args.path, { kind: args.kind, resolveDir: args.resolveDir, importer: args.importer, pluginData: 'auth-tree-shaking' });
      return resolved.errors.length ? { errors: resolved.errors } : { path: resolved.path, sideEffects: false };
    });
  }
};
