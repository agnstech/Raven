const maxPurchaseFiles = 50;

export async function checkPurchaseFiles(files: File[], signal: AbortSignal) {
  if (!files.length || files.length > maxPurchaseFiles)
    throw new Error(`Choose between 1 and ${maxPurchaseFiles} files at a time.`);
  const seen = new Map<string, number>();
  const entries: { id: number; file: File; problem: string }[] = [];
  for (const file of files) {
    signal.throwIfAborted();
    const sheet = /\.(xlsx|csv)$/i.test(file.name);
    let problem = "";
    if (!file.size) problem = "Empty file";
    else if (
      !sheet &&
      !/\.(pdf|png|jpe?g)$/i.test(file.name) &&
      !/^(application\/pdf|image\/(png|jpeg))$/.test(file.type)
    )
      problem = "Unsupported file type";
    else if (file.size > (sheet ? 2_000_000 : 12_000_000))
      problem = sheet ? "Over 2 MB" : "Over 12 MB";
    else {
      try {
        const bytes = await file.arrayBuffer();
        signal.throwIfAborted();
        const key = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).join(",");
        const original = seen.get(key);
        if (original) problem = "Duplicate of file " + original;
        else seen.set(key, entries.length + 1);
      } catch {
        signal.throwIfAborted();
        problem = "Could not check file for duplicates";
      }
    }
    entries.push({ id: entries.length + 1, file, problem });
  }
  signal.throwIfAborted();
  return entries;
}
