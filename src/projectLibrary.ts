export type ProjectTab = "active" | "archived" | "trash";
export type ProjectSort = "default" | "recent" | "name";
type Flags = { pinned?: boolean; pinnedAt?: number; archived?: boolean };
type ProjectCard = {
  key: string;
  label: string;
  updated: number;
  flags: Flags;
} & (
  { kind: "folder"; scenes: ProjectInfo[] } |
  { kind: "project"; project: ProjectInfo }
);

const compareText = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" }).compare;
export const projectLabel = (project: ProjectInfo) => project.displayName || project.name;
export const chapterOrder = (a: ProjectInfo, b: ProjectInfo) =>
  (a.order ?? 9999) - (b.order ?? 9999) || compareText(projectLabel(a), projectLabel(b));
const normalize = (value: string) => value.normalize("NFKC").toLowerCase().trim();
const updated = (project: ProjectInfo) => Date.parse(project.updatedAt) || 0;

// One ordered list keeps visual order, Tab order and the first keyboard result in sync.
export function projectBrowser(list: ProjectList, tab: ProjectTab, folder: string | null, query: string, sort: ProjectSort) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  const searching = words.length > 0;
  function matches(...fields: (string | undefined | null)[]) {
    if (!searching) return true;
    const text = normalize(fields.join(" "));
    return words.every(word => text.includes(word));
  }
  const folders = new Map<string, ProjectInfo[]>();
  for (const name of list.folders || []) folders.set(name, []);
  for (const project of list.projects) {
    if (!project.folder) continue;
    if (!folders.has(project.folder)) folders.set(project.folder, []);
    if (!project.archived) folders.get(project.folder)!.push(project);
  }
  const folderNames = Array.from(folders.keys()).sort(compareText);
  const settings = (name: string): Flags => list.folderSettings?.[name] || {};
  const cards: ProjectCard[] = [];
  if (tab !== "trash" && !folder) {
    for (const name of folderNames) {
      const flags = settings(name);
      if (!!flags.archived !== (tab === "archived") || !matches(name)) continue;
      const scenes = folders.get(name)!.sort(chapterOrder);
      cards.push({
        kind: "folder", key: "folder:" + name, label: name, scenes, flags,
        updated: scenes.reduce((latest, scene) => Math.max(latest, updated(scene)), 0),
      });
    }
  }
  if (tab !== "trash") {
    for (const project of list.projects) {
      // Archiving a folder hides the whole group without rewriting its members.
      // Individually archived scenes remain separate cards in the archive.
      if (folder) {
        if (project.folder !== folder || project.archived) continue;
      } else {
        const archivedGroup = !!project.folder && !!settings(project.folder).archived;
        if (!!(project.archived || archivedGroup) !== (tab === "archived")) continue;
        if (!searching && project.folder && !project.archived && (!project.pinned || archivedGroup)) continue;
      }
      if (!matches(project.name, project.displayName, project.folder)) continue;
      cards.push({ kind: "project", key: "project:" + project.name, label: projectLabel(project), project, flags: project, updated: updated(project) });
    }
  }
  cards.sort((a, b) => {
    const priority = Number(!!b.flags.pinned) - Number(!!a.flags.pinned);
    if (priority) return priority;
    if (a.flags.pinned && b.flags.pinned) {
      const newestPin = (b.flags.pinnedAt || 0) - (a.flags.pinnedAt || 0);
      if (newestPin) return newestPin;
    }
    if (sort === "recent" && a.updated !== b.updated) return b.updated - a.updated;
    if (sort === "name") return compareText(a.label, b.label);
    if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
    if (a.kind === "project" && b.kind === "project") return chapterOrder(a.project, b.project);
    return compareText(a.label, b.label);
  });
  const trash = tab === "trash" ? list.trash.filter(item => matches(item.name)) : [];
  return { cards, trash, folderNames, searching };
}
