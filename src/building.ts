/** A building keeps its id when its rules change or move to another link. */
export interface Building {
  id: string;
  /** What people read in the reports. */
  name: string;
  rulesUrl: string;
}

/** Reads one entry of HOUSE_RULES_URLS, such as "harbor-lofts=https://...". The URL can have more "=". */
export function parseBuilding(entry: string): Building {
  const [id = "", ...url] = entry.split("=");
  return { id: id.trim(), name: displayName(id.trim()), rulesUrl: url.join("=").trim() };
}

export function isBuildingId(id: string): boolean {
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(id);
}

/** "harbor-lofts" is shown as "Harbor Lofts". */
function displayName(id: string): string {
  return id
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}
