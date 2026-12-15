// why: The id is derived from the bytes, so uploading the same text again finds the same id.
export async function run(ctx) {
  ctx.show('table', [{ cid: ctx.state.upload.cid, exists: ctx.state.exists.exists ?? ctx.state.exists }]);
  ctx.log(`Open it at ${ctx.sites.hashbin}/${ctx.state.upload.cid}`);
}
