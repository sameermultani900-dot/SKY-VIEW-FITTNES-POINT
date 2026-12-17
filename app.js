async function nextMemberCode(db) {
  const { data, error } = await db
    .from("profiles")
    .select("member_code")
    .eq("role", "member");

  if (error) throw error;

  let max = 0;

  for (const row of data || []) {
    const match = String(row.member_code || "").match(/^SVFP(\d+)$/i);
    if (match) max = Math.max(max, Number(match[1]));
  }

  return `SVFP${String(max + 1).padStart(3, "0")}`;
}
