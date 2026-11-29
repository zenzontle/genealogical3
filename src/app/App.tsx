import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { driveSync } from '../lib/driveSync';
import { useDriveSync } from '../hooks/useDriveSync';
import { DriveSyncStatus } from '../components/DriveSyncStatus';
import { DriveConflictDialog } from '../components/DriveConflictDialog';
import {
  ReactFlow,
  Background,
  ConnectionMode,
  Controls,
  type Connection,
  type Edge,
  NodeChangeset,
  type ReactFlowInstance,
  useNodesState,
} from '@xyflow/react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  CircleHelp,
  Download,
  FileImage,
  FileText,
  Heart,
  Home,
  ListChecks,
  Menu,
  Network,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Share2,
  Redo2,
  Undo2,
  X,
} from 'lucide-react';
import { PersonCard, type PersonNode } from '../components/PersonCard';
import { AlignmentGuides } from '../components/AlignmentGuides';
import { cardAlignment, type AlignmentGuide } from '../lib/cardAlignment';
import { BrandMark } from '../components/BrandMark';
import { GitHubIcon } from '../components/GitHubIcon';
import { PersonEditor } from '../components/PersonEditor';
import { RelationshipEditor } from '../components/RelationshipEditor';
import { TreeHealthPanel } from '../components/TreeHealthPanel';
import { findTreeIssues, isProblem, type HealthFix, type HealthIssue } from '../lib/treeHealth';
import { HomeScreen } from '../components/HomeScreen';
import { useDriveWorkspace } from '../hooks/useDriveWorkspace';
import { HeaderPersonSearch } from '../components/HeaderPersonSearch';
import { TreeActionDialog, type TreeAction } from '../components/TreeActionDialog';
import { WorkspaceDeletionDialog } from '../components/WorkspaceDeletionDialog';
import { useWorkspaceDeletion } from '../hooks/useWorkspaceDeletion';
import { driveTreeName, type WorkspaceEntry } from '../lib/workspaceEntries';
import { displayName } from '../lib/personNames';
import { Toaster, useToast, type ToastState } from '../toaster';
import { useTreeImport } from '../hooks/useTreeImport';
import { useTreeExport, type ExportFormat } from '../hooks/useTreeExport';
import { DriveConnectionControls } from '../components/DriveConnectionControls';
import { RelationshipEdge } from '../components/RelationshipEdge';
import { FamilyEdge } from '../components/FamilyEdge';
import { PartnerConnector, type PartnerNode } from '../components/PartnerConnector';
import { partnerConnectors, partnerNodeId } from '../lib/partnerConnectors';
import { relationshipEdges } from '../lib/relationshipEdges';
import { calculateKinships, kinshipPathIds, type KinshipResult } from '../lib/kinship';
import { resolveTreeView, visibleTree, type TreeView } from '../lib/treeView';
import { movePeopleToPositions, personPositionAtViewCenter } from '../lib/canvasPosition';
import { arrangeTree } from '../lib/treeLayout';
import { useConnectorProximity } from '../hooks/useConnectorProximity';
import {
  addRelation,
  addChildToPartners,
  lifeDatesError,
  makePerson,
  makeTree,
  personCardSize,
  removePeople,
  setHomePerson,
  relationFromConnection,
  relationToRelative,
  removeRelation,
  updateRelation,
  updatePerson,
  timestampDataChange,
  treeDocumentVersion,
  uid,
  type HandleSide,
  type LifeDates,
  type RelativeRole,
  type Tree,
} from '../lib/model';
import {
  duplicateSavedTree,
  getDriveLink,
  getTree,
  listTrees,
  listDriveLinks,
  type DriveLink,
  saveTree,
  storedTreeData,
  TreeChangedError,
  updateLinkedTree,
} from '../lib/storage';
import {
  authorizeDrive,
  disconnectDrive,
  driveConfigured,
  getDriveConnection,
  getDriveGeneration,
  openDriveTree,
  queueDriveOperation,
  verifyDriveRestoreLocked,
  type DriveFile,
  type RestoreWarning,
  type PhotoProgress,
} from '../lib/drive';

type CanvasNode = PersonNode | PartnerNode;
const nodeTypes = { person: PersonCard, partnerConnector: PartnerConnector };
const edgeTypes = { relationship: RelationshipEdge, family: FamilyEdge };
const cloneTree = (tree: Tree): Tree => structuredClone(tree);
const IDLE: ToastState = { status: 'idle' };
const byRecent = (a: Tree, b: Tree) => b.updatedAt - a.updatedAt;
const withTree = (trees: Tree[], tree: Tree) =>
  [tree, ...trees.filter((item) => item.id !== tree.id)].sort(byRecent);
const measuredSizes = (nodes: CanvasNode[]) =>
  new Map(
    nodes.flatMap((node) =>
      node.measured?.width && node.measured.height
        ? [[node.id, { width: node.measured.width, height: node.measured.height }] as const]
        : [],
    ),
  );
const exportButtons: { format: ExportFormat; Icon: typeof Download; title: string }[] = [
  { format: 'JSON', Icon: Download, title: 'Download editable backup' },
  { format: 'GEDCOM', Icon: Share2, title: 'Download GEDCOM for other genealogy apps' },
  { format: 'PNG', Icon: FileImage, title: 'Download image' },
  { format: 'PDF', Icon: FileText, title: 'Download printable PDF' },
];
type SaveState = 'draft' | 'saved' | 'saving' | 'error';
type TreeChange = 'data' | 'navigation';
type CommitOptions = {
  record?: boolean;
  persist?: boolean;
  // Renames persist before committing; reuse the exact timestamps that were written.
  timestamps?: Pick<Tree, 'updatedAt' | 'dataUpdatedAt'>;
};

export default function App() {
  const [screen, setScreen] = useState<'home' | 'editor'>('home');
  const [library, setLibrary] = useState<Tree[]>([]);
  const [libraryState, setLibraryState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [duplicatingTreeId, setDuplicatingTreeId] = useState<string | null>(null);
  const duplicateBusy = useRef(false);
  const fitButtonRef = useRef<HTMLButtonElement>(null);
  const [tree, setTree] = useState<Tree | null>(null);
  const people = tree?.people;
  const relations = tree?.relations;
  const homePersonId = tree?.homePersonId ?? null;
  const kinships = useMemo(
    () =>
      people && relations
        ? calculateKinships({ people, relations, homePersonId })
        : new Map<string, KinshipResult>(),
    [people, relations, homePersonId],
  );
  const home = tree?.people.find((p) => p.id === tree.homePersonId) || null;
  const [healthOpen, setHealthOpen] = useState(false);
  const healthButtonRef = useRef<HTMLButtonElement>(null);
  const healthIssues = useMemo(
    () => (people && relations ? findTreeIssues({ people, relations }) : []),
    [people, relations],
  );
  const healthProblems = healthIssues.filter(isProblem).length;
  // The person chosen to relate the selected person to; null means deliberately none. The
  // choice holds only while the same other cards are selected alongside that person.
  const [comparison, setComparison] = useState<{
    treeId: string;
    personId: string;
    alongside: string;
    otherId: string | null;
  } | null>(null);
  const [dateDrafts, setDateDrafts] = useState<Record<string, LifeDates>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedRelationId, setSelectedRelationId] = useState<string | null>(null);
  const [treeView, setTreeView] = useState<(TreeView & { treeId: string }) | null>(null);
  const treeId = tree?.id;
  const canvasView = useMemo(
    () =>
      people && relations && treeView && treeView.treeId === treeId
        ? resolveTreeView({ people, relations }, treeView)
        : null,
    [people, relations, treeId, treeView],
  );
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [notice, setNotice] = useState<ToastState>(IDLE);
  const [treeAction, setTreeAction] = useState<TreeAction | null>(null);
  const [driveFile, setDriveFile] = useState<DriveFile | null>(null);
  const [restoreWarnings, setRestoreWarnings] = useState<RestoreWarning[]>([]);
  const [photoProgress, setPhotoProgress] = useState<PhotoProgress | null>(null);
  const driveOperationBusy = useRef(false);
  const [conflictTreeId, setConflictTreeId] = useState<string | null>(null);
  const [driveLinks, setDriveLinks] = useState<DriveLink[]>([]);
  const driveWorkspace = useDriveWorkspace(screen === 'home');
  const driveReady = driveWorkspace.ready;
  const [driveBusy, setDriveBusy] = useState(false);
  const [pendingCenter, setPendingCenter] = useState<{ treeId: string; personId: string } | null>(
    null,
  );
  const [mobilePanel, setMobilePanel] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarRevealedBySelection, setSidebarRevealedBySelection] = useState(false);
  const [nodes, setNodes, onNodesChange] = useNodesState<CanvasNode>([]);
  const [alignmentGuides, setAlignmentGuides] = useState<AlignmentGuide[]>([]);
  const history = useRef<Tree[]>([]),
    future = useRef<Tree[]>([]),
    navigation = useRef(0),
    treeRef = useRef<Tree | null>(null),
    draftTree = useRef(false),
    saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null),
    saveCounter = useRef(0),
    libraryRefresh = useRef(0),
    saveQueue = useRef<Promise<unknown>>(Promise.resolve()),
    storageRefresh = useRef<Promise<void>>(Promise.resolve()),
    persistedTrees = useRef(new Map<string, Tree>()),
    saveEpochs = useRef(new Map<string, number>()),
    fileInput = useRef<HTMLInputElement>(null),
    flowRef = useRef<ReactFlowInstance<CanvasNode> | null>(null),
    canvasRef = useRef<HTMLDivElement>(null),
    fitViewOnOpen = useRef(false),
    movingRef = useRef(false);
  const cancelSaveTimer = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
  }, []);
  /** Drops the pending autosave and makes in-flight saves ignore their result. */
  const supersedeSaves = useCallback(() => {
    cancelSaveTimer();
    return ++saveCounter.current;
  }, [cancelSaveTimer]);
  const removingLocal = useRef(new Set<string>());
  const removedLocal = useRef(new Set<string>());
  const deletion = useWorkspaceDeletion({
    operationBusy: driveOperationBusy,
    onBusy: setDriveBusy,
    onDriveDeleted: driveWorkspace.removeFile,
    beforeLocalRemoval: async (id) => {
      removingLocal.current.add(id);
      if (treeRef.current?.id === id) supersedeSaves();
      await saveQueue.current.catch(() => undefined);
      return async () => {
        removingLocal.current.delete(id);
        // A rollback must persist edits whose autosaves were suppressed during deletion.
        if (!removedLocal.current.has(id) && treeRef.current?.id === id) await saveNow();
      };
    },
    onRemoved: (treeId, backupId) => {
      if (treeId) removedLocal.current.add(treeId);
      setLibrary((previous) => previous.filter((item) => item.id !== treeId));
      setDriveLinks((previous) =>
        previous.filter((link) => link.treeId !== treeId && link.id !== backupId),
      );
      if (treeRef.current?.id === treeId) {
        treeRef.current = null;
        setTree(null);
        setScreen('home');
      }
      if (backupId && driveFile?.id === backupId) {
        setDriveFile(null);
        setRestoreWarnings([]);
      }
      if (backupId) void driveWorkspace.refresh();
    },
  });
  useConnectorProximity(canvasRef, screen === 'editor');
  useEffect(() => () => void supersedeSaves(), [supersedeSaves]);
  const exports = useTreeExport(screen === 'editor' ? tree?.id : undefined, () => treeRef.current);
  const imports = useTreeImport(
    (copy) => setLibrary((previous) => withTree(previous, copy)),
    async () => {
      setLibrary((await listTrees()).sort(byRecent));
      setLibraryState('ready');
    },
  );
  const showError = useCallback((error: unknown) => {
    setNotice({
      status: 'error',
      message: error instanceof Error ? error.message : 'Something went wrong.',
    });
  }, []);
  const refreshLibrary = useCallback(async () => {
    const request = ++libraryRefresh.current;
    try {
      const trees = await listTrees();
      if (request !== libraryRefresh.current) return false;
      // Keep local trees usable even if reading their associations fails.
      setLibrary(trees.sort(byRecent));
      setLibraryState('ready');
      const links = await listDriveLinks();
      if (request !== libraryRefresh.current) return false;
      setDriveLinks(links);
      const active = treeRef.current;
      if (active && !draftTree.current) {
        const link = links.find((item) => item.treeId === active.id);
        setDriveFile(link || null);
        setRestoreWarnings(link?.restoreWarnings || []);
      }
      return true;
    } catch (error) {
      if (request !== libraryRefresh.current) return false;
      setLibraryState((previous) => (previous === 'ready' ? previous : 'error'));
      showError(error);
      return false;
    }
  }, [showError]);
  useEffect(() => {
    const refreshFromAnotherTab = () => {
      void refreshLibrary();
      const active = treeRef.current;
      if (!active || draftTree.current || !persistedTrees.current.has(active.id)) return;
      const request = navigation.current;
      const epoch = saveEpochs.current.get(active.id) || 0;
      const invalidate = (message: string) => {
        if ((saveEpochs.current.get(active.id) || 0) !== epoch) return;
        saveEpochs.current.set(active.id, epoch + 1);
        if (treeRef.current?.id !== active.id) return;
        supersedeSaves();
        if (request === navigation.current) ++navigation.current;
        treeRef.current = null;
        void driveSync.discardEdits(active.id).catch(showError);
        history.current = [];
        future.current = [];
        setTree(null);
        setTreeAction(null);
        setConflictTreeId(null);
        setPendingCenter(null);
        setSelectedId(null);
        setSelectedRelationId(null);
        setScreen('home');
        setNotice({ status: 'info', message });
      };
      // Hold saves until the stored version is checked, then reject stale queued snapshots.
      storageRefresh.current = storageRefresh.current.then(async () => {
        try {
          const latest = await getTree(active.id);
          const baseline = persistedTrees.current.get(active.id) || active;
          if (latest && storedTreeData(latest) === storedTreeData(baseline)) return;
          invalidate(
            'This tree changed in another tab. Reopen it from Workspace to load the current version.',
          );
        } catch (error) {
          invalidate(
            'Could not check this tree for changes from another tab. Reopen it from Workspace before editing.',
          );
          showError(error);
        }
      });
    };
    refreshLibrary();
    window.addEventListener('tree-storage-changed', refreshLibrary);
    window.addEventListener('tree-storage-refreshed', refreshFromAnotherTab);
    return () => {
      window.removeEventListener('tree-storage-changed', refreshLibrary);
      window.removeEventListener('tree-storage-refreshed', refreshFromAnotherTab);
    };
  }, [refreshLibrary, showError, supersedeSaves]);
  const queueSave = useCallback((value: Tree, expected?: Tree) => {
    const epoch = saveEpochs.current.get(value.id) || 0;
    const queued = saveQueue.current
      .catch(() => undefined)
      .then(async () => {
        let checked: Promise<void>;
        do {
          checked = storageRefresh.current;
          await checked;
        } while (checked !== storageRefresh.current);
        if ((saveEpochs.current.get(value.id) || 0) !== epoch) throw new TreeChangedError();
        if (removingLocal.current.has(value.id) || removedLocal.current.has(value.id)) return;
        const saved = await saveTree(value, expected ?? persistedTrees.current.get(value.id));
        if ((saveEpochs.current.get(value.id) || 0) === epoch)
          persistedTrees.current.set(value.id, value);
        return saved;
      });
    saveQueue.current = queued;
    return queued;
  }, []);
  const persistOnClose = useCallback(async () => {
    if (!treeRef.current || draftTree.current) return;
    cancelSaveTimer();
    await queueSave(treeRef.current);
  }, [cancelSaveTimer, queueSave]);
  const syncViews = useDriveSync(persistOnClose, showError);
  const activeDriveLink = tree
    ? (syncViews[tree.id]?.link ?? driveLinks.find((link) => link.treeId === tree.id))
    : undefined;
  // Linked trees sync automatically; the manual save only creates the first backup.
  const driveLinked = Boolean(activeDriveLink || driveFile);
  const commit = useCallback(
    (
      next: Tree,
      change: TreeChange,
      { record = true, persist = true, timestamps }: CommitOptions = {},
    ) => {
      const previous = treeRef.current;
      if (!previous || next === previous) return;
      const stamped = timestamps
        ? { ...next, updatedAt: timestamps.updatedAt, dataUpdatedAt: timestamps.dataUpdatedAt }
        : change === 'data'
          ? timestampDataChange(next, previous)
          : {
              ...next,
              updatedAt: persist ? Date.now() : next.updatedAt,
              dataUpdatedAt: previous.dataUpdatedAt,
            };
      if (record) {
        history.current.push(cloneTree(previous));
        if (history.current.length > 50) history.current.shift();
        future.current = [];
      }
      const updated = {
        ...stamped,
        version: treeDocumentVersion(stamped),
      };
      treeRef.current = updated;
      setTree(updated);
      // Viewport updates do not turn an untouched new tree into a saved tree.
      if (change === 'data') draftTree.current = false;
      if (change === 'data') driveSync.noteEdit(updated.id, updated.dataUpdatedAt);
      if (draftTree.current) return;
      if (!persist) {
        setSaveState('saved');
        return;
      }
      setSaveState('saving');
      if (saveTimer.current) clearTimeout(saveTimer.current);
      const count = ++saveCounter.current;
      const persistUpdate = async () => {
        saveTimer.current = null;
        try {
          await queueSave(updated);
          if (count === saveCounter.current) {
            setSaveState('saved');
            refreshLibrary();
          }
        } catch (error) {
          if (count === saveCounter.current) {
            setSaveState('error');
            showError(error);
          }
        }
      };
      // Persist data edits promptly; navigation must never postpone pending data.
      if (change === 'data') void persistUpdate();
      else saveTimer.current = setTimeout(persistUpdate, 450);
    },
    [queueSave, refreshLibrary, showError],
  );
  const openTree = async (id: string, draft?: Tree) => {
    const request = ++navigation.current;
    try {
      if (saveTimer.current && treeRef.current) {
        cancelSaveTimer();
        await queueSave(treeRef.current);
      }
      await saveQueue.current.catch((error: unknown) => {
        if (!(error instanceof TreeChangedError)) throw error;
      });
      const found = draft || (await getTree(id));
      if (!found) throw Error('This tree was not found.');
      const link = draft ? undefined : await getDriveLink(id);
      if (request !== navigation.current) return false;
      if (!draft) persistedTrees.current.set(found.id, found);
      history.current = [];
      future.current = [];
      treeRef.current = found;
      draftTree.current = !!draft;
      fitViewOnOpen.current =
        found.people.length > 0 &&
        (window.innerWidth < 700 || (found.viewport.x === 0 && found.viewport.y === 0));
      setTree(found);
      setNodes([]);
      setDateDrafts({});
      setSelectedId(null);
      setSelectedRelationId(null);
      setTreeView(null);
      setPendingCenter(null);
      setComparison(null);
      setHealthOpen(false);
      setDriveFile(
        link
          ? {
              id: link.id,
              name: link.name,
              description: link.description,
              modifiedTime: link.modifiedTime,
            }
          : null,
      );
      setRestoreWarnings(link?.restoreWarnings || []);
      setScreen('editor');
      setSaveState(draft ? 'draft' : 'saved');
      setNotice(IDLE);
      return true;
    } catch (error) {
      if (request === navigation.current) showError(error);
      return false;
    }
  };
  const createTree = async () => {
    const newTree = makeTree('My family tree');
    await openTree(newTree.id, newTree);
  };
  const apply = useCallback(
    (update: (current: Tree) => Tree, record = true) => {
      if (!treeRef.current) return false;
      try {
        commit(update(treeRef.current), 'data', { record });
        setNotice(IDLE);
        return true;
      } catch (error) {
        showError(error);
        return false;
      }
    },
    [commit, showError],
  );
  const editLifeDates = (personId: string, changes: Partial<LifeDates>) => {
    const current = treeRef.current?.people.find((p) => p.id === personId);
    if (!current) return;
    const dates = {
      ...(dateDrafts[personId] || {
        born: current.born,
        died: current.died,
        lifeStatus: current.lifeStatus,
      }),
      ...changes,
    };
    setDateDrafts((previous) => {
      const next = { ...previous };
      if (lifeDatesError(dates)) next[personId] = dates;
      else delete next[personId];
      return next;
    });
    if (!lifeDatesError(dates)) apply((t) => updatePerson(t, { ...current, ...dates }));
  };
  const addPerson = (relative?: RelativeRole) => {
    const current = treeRef.current;
    if (!current) return;
    const selected = relative ? current.people.find((p) => p.id === selectedId) : undefined;
    const shift = (current.people.length % 4) * 30;
    const size = canvasRef.current?.getBoundingClientRect();
    if (!size || !flowRef.current) return;
    const center = personPositionAtViewCenter(flowRef.current.getViewport(), size);
    const x = selected ? selected.x + (relative === 'partner' ? 350 : shift) : center.x;
    const y = selected
      ? selected.y + (relative === 'parent' ? -220 : relative === 'child' ? 220 : 0)
      : center.y;
    const person = makePerson('', x, y);
    let next = { ...current, people: [...current.people, person] };
    if (selected && relative)
      next = addRelation(next, relationToRelative(selected.id, person.id, relative));
    try {
      commit(next, 'data');
    } catch (error) {
      showError(error);
      return;
    }
    selectPerson(person.id);
    if (relative)
      requestAnimationFrame(() =>
        flowRef.current?.setCenter(
          person.x + personCardSize.width / 2,
          person.y + personCardSize.height / 2,
          {
            zoom: Math.min(flowRef.current?.getZoom() || 1, 1.1),
            duration: 350,
          },
        ),
      );
  };
  const deletePeople = useCallback((ids: string[]) => {
    const current = treeRef.current;
    const selected = new Set(ids);
    const targets = current?.people.filter((p) => selected.has(p.id));
    if (!current || !targets?.length) return;
    const person = targets[0];
    setTreeAction(
      targets.length > 1
        ? {
            kind: 'delete-people',
            treeId: current.id,
            personIds: targets.map((p) => p.id),
            isHome: targets.some((p) => p.id === current.homePersonId),
          }
        : {
            kind: 'delete-person',
            treeId: current.id,
            personId: person.id,
            name: person.name,
            isHome: current.homePersonId === person.id,
          },
    );
  }, []);
  const connect = (connection: Connection) => {
    const a = connection.source,
      b = connection.target;
    if (!a || !b || !connection.sourceHandle || !connection.targetHandle) return;
    const partner = treeRef.current?.relations.find(
      (r) => r.type === 'partner' && (partnerNodeId(r.id) === a || partnerNodeId(r.id) === b),
    );
    if (partner) {
      apply((t) => addChildToPartners(t, partner.id, partnerNodeId(partner.id) === a ? b : a));
      return;
    }
    const sh = connection.sourceHandle.replace('-target', ''),
      th = connection.targetHandle.replace('-target', '');
    const relation = relationFromConnection(a, b, sh as HandleSide, th as HandleSide);
    apply((t) => addRelation(t, relation));
  };
  const connectFromPanel = (targetId: string, role: RelativeRole) => {
    if (!selectedId) return;
    const relation = relationToRelative(selectedId, targetId, role);
    apply((t) => addRelation(t, relation));
  };
  /** Restores the newest snapshot in `from` and files the current tree under `to`. */
  const stepHistory = (from: Tree[], to: Tree[]) => {
    const target = from.at(-1),
      current = treeRef.current;
    if (!target || !current) return;
    try {
      commit(target, 'data', { record: false });
      from.pop();
      to.push(cloneTree(current));
      setDateDrafts({});
    } catch (error) {
      showError(error);
    }
  };
  const undo = () => stepHistory(history.current, future.current);
  const redo = () => stepHistory(future.current, history.current);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // Workspace keeps the last tree in memory; its history must not be reachable there.
      if (screen !== 'editor' || document.querySelector('.local-dialog[open]')) return;
      if (e.defaultPrevented || e.altKey) return;
      const target = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)
        return;
      if (target instanceof Element && target.closest('.person-search')) return;
      const mod = e.ctrlKey || e.metaKey;
      const letter = e.key.toLowerCase();
      if (mod && (letter === 'z' || letter === 'y')) {
        e.preventDefault();
        if (letter === 'z' && !e.shiftKey) undo();
        else redo();
      } else if (mod && letter === 'a' && !e.shiftKey) {
        if (!treeRef.current?.people.length) return;
        e.preventDefault();
        setNodes((current) =>
          current.map((node) => ({
            ...node,
            selected: node.type === 'person' && (!canvasView || canvasView.visible.has(node.id)),
          })),
        );
      } else if (mod || e.shiftKey) {
        return;
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        // A partner connector opens its relationship without clearing card selection, so the
        // relationship shown in the panel wins. Undo can remove it, so check it still exists.
        const relationId = treeRef.current?.relations.some((r) => r.id === selectedRelationId)
          ? selectedRelationId
          : null;
        if (relationId) {
          e.preventDefault();
          apply((t) => removeRelation(t, relationId));
          setSelectedRelationId(null);
        } else if (selectedPersonIds.length) {
          e.preventDefault();
          deletePeople(selectedPersonIds);
        }
      } else if (e.key === 'Escape') {
        // Closing the panel from inside it would drop keyboard focus to the page.
        if (target.closest('#details-panel')) return;
        if (!selectedPersonIds.length && !selectedRelationId && !selectedId) return;
        e.preventDefault();
        setNodes((current) => current.map((node) => ({ ...node, selected: false })));
        setSelectedId(null);
        setSelectedRelationId(null);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  const showPerson = useCallback((id: string) => {
    setSelectedId(id);
    setSelectedRelationId(null);
    setSidebarRevealedBySelection(true);
  }, []);
  useEffect(() => {
    if (!tree) return;
    setNodes((currentNodes) => {
      const existing = new Map(currentNodes.map((node) => [node.id, node]));
      return tree.people.map((p) => ({
        ...existing.get(p.id),
        id: p.id,
        type: 'person',
        selected: existing.get(p.id)?.selected ?? selectedId === p.id,
        position: movingRef.current
          ? existing.get(p.id)?.position || { x: p.x, y: p.y }
          : { x: p.x, y: p.y },
        data: {
          person: p,
          homeName: home ? displayName(home) : null,
          isHome: tree.homePersonId === p.id,
          kinship: kinships.get(p.id),
          selected: selectedId === p.id,
          onDelete: (id: string) => deletePeople([id]),
          onSelect: showPerson,
        },
        draggable: true,
      }));
    });
  }, [tree, kinships, home, selectedId, setNodes, deletePeople, showPerson]);
  const selectPerson = useCallback(
    (id: string) => {
      setNodes((current) =>
        current.map((node) => ({
          ...node,
          selected: node.id === id,
        })),
      );
      showPerson(id);
    },
    [setNodes, showPerson],
  );
  const selectPartner = useCallback((id: string) => {
    setSelectedRelationId(id);
    setSelectedId(null);
    setSidebarRevealedBySelection(true);
  }, []);
  const onSelectionChange = useCallback(({ nodes: selection }: { nodes: CanvasNode[] }) => {
    const ids = selection.filter((node) => node.type === 'person').map((node) => node.id);
    setSelectedId((active) => (active && ids.includes(active) ? active : (ids[0] ?? null)));
    if (ids.length) {
      setSelectedRelationId(null);
      setSidebarRevealedBySelection(true);
    }
  }, []);
  const selectedPersonIds = useMemo(() => {
    const currentPeople = new Set(people?.map((person) => person.id));
    return nodes
      .filter(
        (node) =>
          node.type === 'person' &&
          node.selected &&
          currentPeople.has(node.id) &&
          (!canvasView || canvasView.visible.has(node.id)),
      )
      .map((node) => node.id);
  }, [nodes, people, canvasView]);
  const selectedAlongside = selectedPersonIds
    .filter((id) => id !== selectedId)
    .sort()
    .join(',');
  /** An explicit choice wins; otherwise two selected cards are compared with each other. */
  const compareId = useMemo(() => {
    if (!selectedId || !treeId) return null;
    const chosen =
      comparison?.treeId === treeId &&
      comparison.personId === selectedId &&
      comparison.alongside === selectedAlongside
        ? comparison.otherId
        : selectedPersonIds.length === 2 && selectedPersonIds.includes(selectedId)
          ? selectedPersonIds.find((id) => id !== selectedId)!
          : null;
    return chosen && chosen !== selectedId && people?.some((p) => p.id === chosen) ? chosen : null;
  }, [comparison, treeId, selectedId, selectedAlongside, selectedPersonIds, people]);
  const compared = useMemo(() => {
    if (!compareId || !selectedId || !people || !relations) return null;
    return {
      kinship: calculateKinships({ people, relations, homePersonId: compareId }).get(selectedId),
      reverse: calculateKinships({ people, relations, homePersonId: selectedId }).get(compareId),
    };
  }, [compareId, selectedId, people, relations]);
  const kinshipPath = useMemo(() => {
    if (!selectedId) return null;
    const origin = compareId ?? homePersonId;
    if (!origin || selectedId === origin) return null;
    if (!compareId && selectedPersonIds.length > 1) return null;
    const match = (compareId ? compared?.kinship : kinships.get(selectedId))?.primary;
    if (!match?.steps.length) return null;
    const path = kinshipPathIds(origin, match);
    // A partly hidden path would lead nowhere on the canvas.
    if (canvasView && [...path.people].some((id) => !canvasView.visible.has(id))) return null;
    return path;
  }, [homePersonId, compareId, compared, selectedId, selectedPersonIds, kinships, canvasView]);
  const expandBranch = useCallback(
    (id: string) =>
      setTreeView((view) => view && { ...view, collapsed: view.collapsed.filter((c) => c !== id) }),
    [],
  );
  const deletionAnchorId =
    selectedId && selectedPersonIds.includes(selectedId) ? selectedId : selectedPersonIds[0];
  const canvas = useMemo(() => {
    if (!tree) return { shown: null, shownNodes: nodes, edges: [] as Edge[], nodes };
    const shown = canvasView ? visibleTree(tree, canvasView.visible) : tree;
    const shownNodes = canvasView ? nodes.filter((node) => canvasView.visible.has(node.id)) : nodes;
    const positions = new Map(shownNodes.map((node) => [node.id, node.position]));
    const sizes = measuredSizes(shownNodes);
    return {
      shown,
      shownNodes,
      edges: relationshipEdges(
        shown,
        positions,
        selectedRelationId,
        selectPerson,
        sizes,
        kinshipPath?.relations,
      ),
      nodes: [
        ...shownNodes.map((node) =>
          node.type === 'person'
            ? {
                ...node,
                data: {
                  ...node.data,
                  selected: node.id === deletionAnchorId,
                  deleteCount: selectedPersonIds.length,
                  onDelete: () => deletePeople(selectedPersonIds),
                  onKinshipPath: kinshipPath?.people.has(node.id),
                  hiddenCount: canvasView?.collapsedCounts.get(node.id),
                  onExpand: expandBranch,
                },
              }
            : node,
        ),
        ...partnerConnectors(shown, positions, selectPartner, sizes),
      ],
    };
  }, [
    tree,
    nodes,
    canvasView,
    kinshipPath,
    expandBranch,
    selectedRelationId,
    selectPerson,
    selectPartner,
    deletionAnchorId,
    selectedPersonIds,
    deletePeople,
  ]);
  /** Each filter change applies to everyone in the tree now; people added later stay visible. */
  const changeView = (change: (view: TreeView) => TreeView, refit = false) => {
    const current = treeRef.current;
    if (!current) return;
    const baseline = new Set(current.people.map((p) => p.id));
    const previous: TreeView =
      canvasView && treeView ? treeView : { focus: null, collapsed: [], baseline };
    const next = { ...change(previous), baseline, treeId: current.id };
    const visible = resolveTreeView(current, next)?.visible;
    setTreeView(visible ? next : null);
    if (visible) {
      setNodes((all) =>
        all.map((node) =>
          node.selected && !visible.has(node.id) ? { ...node, selected: false } : node,
        ),
      );
      if (selectedId && !visible.has(selectedId)) setSelectedId(null);
    }
    if (refit) requestAnimationFrame(() => requestAnimationFrame(() => void fitTree()));
  };
  const clearView = () => {
    changeView(() => ({ focus: null, collapsed: [], baseline: new Set() }), true);
    // The banner's button disappears, so keep keyboard focus on the canvas tools.
    fitButtonRef.current?.focus();
  };
  // A tree edit can hide the selected person, so the editor closes with their card.
  const selected =
    tree?.people.find(
      (p) => p.id === selectedId && (!canvasView || canvasView.visible.has(p.id)),
    ) || null;
  const selectedRelation = tree?.relations.find((r) => r.id === selectedRelationId) || null;
  // Selection temporarily reveals details without changing the toggle preference.
  const revealSidebar = sidebarRevealedBySelection && !!(selected || selectedRelation);
  const sidebarIsCollapsed = sidebarCollapsed && !revealSidebar;
  const mobilePanelIsOpen = mobilePanel || revealSidebar;
  const centerPerson = useCallback((id: string) => {
    const person = treeRef.current?.people.find((value) => value.id === id);
    const flow = flowRef.current;
    if (!person || !flow) return;
    const node = flow.getNode(id);
    const position = node?.position || person;
    void flow.setCenter(
      position.x + (node?.measured?.width || personCardSize.width) / 2,
      position.y + (node?.measured?.height || personCardSize.height) / 2,
      {
        zoom: 1,
        duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 350,
      },
    );
  }, []);
  useEffect(() => {
    if (!pendingCenter) return;
    // Let React Flow measure the canvas after selection expands the sidebar.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (treeRef.current?.id === pendingCenter.treeId) centerPerson(pendingCenter.personId);
        setPendingCenter(null);
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingCenter, centerPerson]);
  const jumpToPerson = (id: string) => {
    const current = treeRef.current;
    if (!current?.people.some((person) => person.id === id)) return;
    // Show everyone again so a hidden person can be found.
    if (canvasView && !canvasView.visible.has(id)) setTreeView(null);
    selectPerson(id);
    setPendingCenter({ treeId: current.id, personId: id });
  };
  const showIssue = (issue: HealthIssue) => {
    const current = treeRef.current;
    const relation = current?.relations.find((r) => r.id === issue.relationId);
    if (!current || !relation) {
      jumpToPerson(issue.personIds[0]);
      return;
    }
    const [personId] = issue.personIds;
    if (canvasView && issue.personIds.some((id) => !canvasView.visible.has(id))) setTreeView(null);
    setNodes((all) => all.map((node) => ({ ...node, selected: false })));
    selectPartner(relation.id);
    setPendingCenter({ treeId: current.id, personId });
  };
  // Goes through the same path as the Status field, so unsaved date edits are kept.
  const fixIssue = (fix: HealthFix) => editLifeDates(fix.personId, { lifeStatus: 'deceased' });
  const saveNow = async (requirePersistence = false) => {
    if (!treeRef.current || draftTree.current) return;
    const count = supersedeSaves();
    try {
      await queueSave(treeRef.current);
      if (count === saveCounter.current) {
        setSaveState('saved');
        refreshLibrary();
      }
    } catch (error) {
      setSaveState('error');
      showError(error);
      if (requirePersistence) throw error;
    }
  };
  const doDrive = async () => {
    if (!driveReady || driveLinked || driveOperationBusy.current || !treeRef.current) return;
    const snapshot = cloneTree(treeRef.current);
    driveOperationBusy.current = true;
    setDriveBusy(true);
    setPhotoProgress(null);
    try {
      draftTree.current = false;
      // Start authorization in the click gesture so first-time consent can open its popup.
      await Promise.all([authorizeDrive(), saveNow(true)]);
      const file = await driveSync.manualSave(snapshot.id, setPhotoProgress, undefined, null);
      if (file) {
        if (treeRef.current?.id === snapshot.id) {
          setDriveFile(file);
          setRestoreWarnings([]);
        }
        setNotice({
          status: file.cleanupWarnings.length ? 'info' : 'success',
          message: [
            `Saved to Google Drive as ${driveTreeName(file.name, file.description)}.`,
            ...file.cleanupWarnings,
          ].join(' '),
        });
      } else if (driveSync.snapshot()[snapshot.id]?.conflict) setConflictTreeId(snapshot.id);
      else if (driveSync.snapshot()[snapshot.id]?.status === 'synced')
        setNotice({ status: 'success', message: 'Your Drive backup is up to date.' });
      await refreshLibrary();
      void driveWorkspace.refresh();
    } catch (error) {
      showError(error);
    } finally {
      driveOperationBusy.current = false;
      setDriveBusy(false);
      setPhotoProgress(null);
    }
  };
  const loadDrive = async (file: DriveFile) => {
    if (driveOperationBusy.current) return;
    const origin = navigation.current;
    driveOperationBusy.current = true;
    setDriveBusy(true);
    setPhotoProgress(null);
    try {
      await authorizeDrive();
      const generation = getDriveGeneration();
      const result = await openDriveTree(file.id, setPhotoProgress);
      if (origin !== navigation.current) return;
      if (generation !== getDriveGeneration() || getDriveConnection() !== 'connected')
        throw Error('Google Drive connection changed. Open the Workspace card again to retry.');
      const imported = result.tree;
      const copy = {
        ...imported,
        id: uid(),
        name: imported.name,
        updatedAt: Date.now(),
      };
      await queueDriveOperation(generation, async () => {
        await verifyDriveRestoreLocked(file.id, generation, result);
        // Keep tree contents, safety flags and association in one locked atomic commit.
        await updateLinkedTree(copy.id, () => {
          if (generation !== getDriveGeneration() || getDriveConnection() !== 'connected')
            throw Error('Google Drive connection changed. Open the Workspace card again to retry.');
          return {
            tree: copy,
            link: {
              treeId: copy.id,
              id: file.id,
              name: file.name,
              description: file.description,
              modifiedTime: file.modifiedTime,
              restoreWarnings: result.restoreWarnings,
              sync: {
                acknowledgedDataUpdatedAt: copy.dataUpdatedAt,
                revision: result.revision,
                pending: false,
              },
            },
          };
        });
      });
      await refreshLibrary();
      if (origin !== navigation.current) return;
      if (!(await openTree(copy.id))) return;
      setDriveFile(file);
      setRestoreWarnings(result.restoreWarnings);
      setNotice({
        status: result.restoreWarnings.length ? 'info' : 'success',
        message: result.restoreWarnings.length
          ? 'Opened an incomplete local working copy. See the missing-portrait warning.'
          : 'Opened a local working copy. Future data edits sync to Drive automatically.',
      });
    } catch (error) {
      if (origin === navigation.current) showError(error);
    } finally {
      driveOperationBusy.current = false;
      setDriveBusy(false);
      setPhotoProgress(null);
    }
  };
  const forgetDrive = async () => {
    if (driveOperationBusy.current) return;
    setDriveBusy(true);
    try {
      await disconnectDrive();
      setNotice({
        status: 'success',
        message: 'Forgot Google Drive access in this browser. Your local tree is still saved.',
      });
    } catch (error) {
      showError(error);
    } finally {
      setDriveBusy(false);
    }
  };
  const rename = (item: Tree) => {
    ++navigation.current;
    setTreeAction({ kind: 'rename', treeId: item.id, name: item.name });
  };
  const duplicate = async (item: Tree) => {
    if (duplicateBusy.current) return;
    ++navigation.current;
    duplicateBusy.current = true;
    setDuplicatingTreeId(item.id);
    try {
      const copy = await duplicateSavedTree(item.id);
      // Keep the persisted copy visible even if the subsequent library read fails.
      setLibrary((previous) => withTree(previous, copy));
      if (await refreshLibrary())
        setNotice({ status: 'success', message: `Created ${copy.name}.` });
    } catch (error) {
      showError(error);
    } finally {
      duplicateBusy.current = false;
      setDuplicatingTreeId(null);
    }
  };
  const removeTree = (entry: WorkspaceEntry) => {
    ++navigation.current;
    deletion.open(entry);
  };
  const submitTreeAction = async (name: string) => {
    const action = treeAction;
    if (!action) return;
    if (action.kind === 'delete-person' || action.kind === 'delete-people') {
      const current = treeRef.current;
      const ids = action.kind === 'delete-person' ? [action.personId] : action.personIds;
      const currentPeople = new Set(current?.people.map((person) => person.id));
      if (
        !current ||
        current.id !== action.treeId ||
        !ids.length ||
        !ids.every((id) => currentPeople.has(id))
      )
        throw Error(
          action.kind === 'delete-person'
            ? 'This person was not found in the current tree.'
            : 'The selected people were not all found in the current tree. Close this dialog and select people again.',
        );
      commit(removePeople(current, ids), 'data');
      const targets = new Set(ids);
      setDateDrafts((previous) => {
        const next = { ...previous };
        ids.forEach((id) => delete next[id]);
        return next;
      });
      setNodes((currentNodes) =>
        currentNodes
          .filter((node) => !targets.has(node.id))
          .map((node) => ({ ...node, selected: false })),
      );
      setSelectedId(null);
      setSelectedRelationId(null);
      return;
    }
    const active = treeRef.current?.id === action.treeId;
    if (active) supersedeSaves();
    // A queued autosave must finish before a rename or deletion can replace its result.
    await saveQueue.current.catch(() => undefined);
    if (action.kind === 'rename') {
      const currentIsActive = treeRef.current?.id === action.treeId;
      const current = currentIsActive ? treeRef.current : await getTree(action.treeId);
      if (!current) throw Error('This tree was not found.');
      if (name !== current.name) {
        let updated = timestampDataChange({ ...current, name }, current);
        try {
          await queueSave(updated, currentIsActive ? undefined : current);
        } catch (error) {
          if (treeRef.current?.id === action.treeId) setSaveState('error');
          throw error;
        }
        const latest = treeRef.current;
        if (latest?.id === action.treeId) {
          // Preserve edits that finished during the write and replace their stale autosave.
          const changedWhileSaving = latest !== current;
          if (changedWhileSaving) updated = timestampDataChange({ ...latest, name }, latest);
          commit(updated, 'data', { persist: changedWhileSaving, timestamps: updated });
        }
        setLibrary((previous) => withTree(previous, updated));
      } else if (treeRef.current?.id === action.treeId && !draftTree.current) {
        try {
          await queueSave(current);
        } catch (error) {
          setSaveState('error');
          throw error;
        }
        setSaveState('saved');
      }
    }
  };
  const leaveEditor = async () => {
    ++navigation.current;
    await saveNow();
    history.current = [];
    future.current = [];
    setPendingCenter(null);
    setScreen('home');
    setSelectedId(null);
    setMobilePanel(false);
  };
  const saveMovedNodes = (movedNodes: CanvasNode[]) => {
    const moving = movedNodes.map((node) => ({ ...nodes.find((n) => n.id === node.id), ...node }));
    // Snap only to the cards the current view shows.
    const { offset } = cardAlignment(
      moving,
      canvas.shownNodes,
      flowRef.current?.getZoom() ?? 1,
      canvas.shown?.relations,
    );
    const aligned = moving.map((node) => ({
      ...node,
      position: { x: node.position.x + offset.x, y: node.position.y + offset.y },
    }));
    const alignedPositions = new Map(aligned.map((node) => [node.id, node.position]));
    setNodes((currentNodes) =>
      currentNodes.map((node) => ({
        ...node,
        position: alignedPositions.get(node.id) ?? node.position,
      })),
    );
    setAlignmentGuides([]);
    movingRef.current = false;
    const current = treeRef.current;
    if (!current) return;
    const next = movePeopleToPositions(current, aligned);
    if (next === current || apply(() => next)) return;
    // A rejected layout edit must also restore the cards rendered during the drag.
    const positions = new Map(current.people.map((p) => [p.id, { x: p.x, y: p.y }]));
    setNodes((nodes) =>
      nodes.map((node) => ({
        ...node,
        position: positions.get(node.id) || node.position,
      })),
    );
  };
  const fitTree = () =>
    flowRef.current?.fitView({
      padding: '10%',
      maxZoom: 1.1,
      duration: 500,
    });
  const arrangeCanvas = () => {
    const current = treeRef.current;
    if (!current) return;
    const next = arrangeTree(current, measuredSizes(nodes));
    if (next !== current && !apply(() => next)) return;
    // Fit after React Flow has rendered the new positions.
    requestAnimationFrame(() => requestAnimationFrame(fitTree));
  };
  const onAlignedNodesChange = useCallback(
    (changeset: NodeChangeset<CanvasNode>) => {
      const changes = changeset.toArray();
      const moving = changes.flatMap((change) => {
        if (change.type !== 'position' || !change.dragging || !change.position) return [];
        const node = nodes.find((node) => node.id === change.id);
        return node ? [{ ...node, position: change.position }] : [];
      });
      if (!moving.length) {
        if (changes.some((change) => change.type === 'position' && change.dragging === false)) {
          setAlignmentGuides([]);
        }
        onNodesChange(changeset);
        return;
      }
      const { offset, guides } = cardAlignment(
        moving,
        canvas.shownNodes,
        flowRef.current?.getZoom() ?? 1,
        canvas.shown?.relations,
      );
      setAlignmentGuides(guides);
      onNodesChange(
        new NodeChangeset(
          changes.map((change) =>
            change.type === 'position' && change.dragging && change.position
              ? {
                  ...change,
                  position: { x: change.position.x + offset.x, y: change.position.y + offset.y },
                }
              : change,
          ),
        ),
      );
    },
    [nodes, onNodesChange, canvas.shownNodes, canvas.shown?.relations],
  );
  const onViewportEnd = (_: unknown, viewport: { x: number; y: number; zoom: number }) => {
    if (movingRef.current) return;
    const current = treeRef.current;
    if (!current) return;
    if (
      Math.abs(current.viewport.x - viewport.x) +
        Math.abs(current.viewport.y - viewport.y) +
        Math.abs(current.viewport.zoom - viewport.zoom) <
      0.01
    )
      return;
    commit({ ...current, viewport }, 'navigation', { record: false });
  };
  const hasInvalidDateDraft = tree?.people.some((p) => !!lifeDatesError(dateDrafts[p.id] || p));
  const unsavedLocal =
    screen === 'editor' &&
    (saveState === 'saving' || saveState === 'error' || !!hasInvalidDateDraft);
  useEffect(() => {
    if (!unsavedLocal) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsavedLocal]);
  const downloadJson = () => exports.run('JSON');
  const localStatus =
    hasInvalidDateDraft && saveState !== 'error'
      ? 'Date edits not saved'
      : saveState === 'saved'
        ? 'Saved locally'
        : saveState === 'draft'
          ? 'Make a change to start saving'
          : saveState === 'saving'
            ? 'Saving locally…'
            : 'Local save failed · export JSON';
  useToast(notice, {
    dismissLabel: 'Dismiss message',
    onDismiss: () => setNotice(IDLE),
  });
  // Export buttons show their own progress, so only results reach the toaster.
  useToast(exports.feedback.status === 'pending' ? IDLE : exports.feedback, {
    onDismiss: exports.dismiss,
    action:
      exports.feedback.status === 'error' ? { label: 'Retry', onClick: exports.retry } : undefined,
  });
  useToast(imports.feedback, {
    onDismiss: imports.dismiss,
    action:
      (imports.feedback.status === 'success' || imports.feedback.status === 'info') &&
      imports.importedId
        ? {
            label: 'Open tree',
            onClick: () => {
              void openTree(imports.importedId!);
              imports.dismiss();
            },
          }
        : imports.feedback.status === 'error'
          ? {
              label: imports.canRetry ? 'Retry' : 'Choose another file',
              onClick: () => (imports.canRetry ? void imports.run() : fileInput.current?.click()),
            }
          : undefined,
  });
  const driveMessage =
    driveBusy && !deletion.action
      ? photoProgress
        ? `${photoProgress.direction === 'upload' ? 'Uploading' : 'Downloading'} photos: ${photoProgress.completed} of ${photoProgress.total}`
        : 'Connecting to Google Drive…'
      : '';
  useToast(
    useMemo(
      (): ToastState => (driveMessage ? { status: 'pending', message: driveMessage } : IDLE),
      [driveMessage],
    ),
  );
  return (
    <>
      <input
        ref={fileInput}
        className="sr-only"
        type="file"
        aria-label="Import tree file"
        accept="application/json,.json,.ged,.gedcom"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void imports.run(f);
          e.currentTarget.value = '';
        }}
      />
      {screen === 'home' ? (
        <HomeScreen
          library={library}
          libraryState={libraryState}
          driveLinks={driveLinks}
          syncViews={syncViews}
          onReviewConflict={setConflictTreeId}
          onRetrySync={(id) => void driveSync.retry(id).catch(showError)}
          driveFiles={driveWorkspace.files}
          driveLoading={driveWorkspace.loading}
          driveError={driveWorkspace.error}
          driveConfigured={driveConfigured}
          driveConnected={driveWorkspace.connection === 'connected'}
          onRetryDrive={() => void driveWorkspace.retry()}
          onRestoreDrive={loadDrive}
          driveControls={
            <DriveConnectionControls
              connection={driveWorkspace.connection}
              configured={driveConfigured}
              ready={driveReady}
              busy={driveBusy}
              onConnect={() => void driveWorkspace.connect()}
              onDisconnect={forgetDrive}
            />
          }
          importBusy={imports.feedback.status === 'pending'}
          driveBusy={driveBusy}
          onRetryLibrary={() => {
            setLibraryState('loading');
            setNotice(IDLE);
            void refreshLibrary();
          }}
          duplicatingTreeId={duplicatingTreeId}
          onDuplicateTree={duplicate}
          onCreateTree={createTree}
          onImportTree={() => fileInput.current?.click()}
          onOpenTree={openTree}
          onRenameTree={rename}
          onRemoveTree={removeTree}
        />
      ) : (
        <div className="app-shell">
          <header className="editor-header">
            <div className="editor-header-left">
              <button
                className="icon-button back-button"
                aria-label="Back to trees"
                onClick={leaveEditor}
              >
                <ArrowLeft size={20} />
              </button>
              <BrandMark small />
              <div className="tree-heading">
                <button
                  className="tree-title"
                  onClick={() => tree && rename(tree)}
                  title="Rename tree"
                >
                  <span className="tree-title-name">{tree?.name}</span>
                  <ChevronDown size={14} />
                </button>
                <div
                  className={`save-status ${hasInvalidDateDraft ? 'error' : saveState}`}
                  role="status"
                >
                  {saveState === 'saved' && !hasInvalidDateDraft && <Check size={12} />}{' '}
                  {localStatus}
                </div>
              </div>
            </div>
            <div className="editor-header-actions">
              {tree && (
                <HeaderPersonSearch key={tree.id} people={tree.people} onJump={jumpToPerson} />
              )}
              {exportButtons.map(({ format, Icon, title }) => (
                <button
                  key={format}
                  className="button header-button"
                  disabled={exports.feedback.status === 'pending'}
                  aria-label={`Export ${format}`}
                  onClick={() => exports.run(format)}
                  title={title}
                >
                  <Icon size={16} />
                  <span>{format}</span>
                </button>
              ))}
              {driveConfigured && !driveLinked && (
                <div className="drive-menu">
                  <button
                    className="button header-button"
                    disabled={driveBusy || !driveReady}
                    title="Save to Google Drive"
                    onClick={() => void doDrive()}
                  >
                    Save to Drive
                  </button>
                  <button
                    className="button mobile-drive-button"
                    disabled={driveBusy || !driveReady}
                    title="Save to Google Drive"
                    onClick={() => void doDrive()}
                  >
                    Drive
                  </button>
                </div>
              )}
              <button
                className="icon-button sidebar-toggle"
                aria-label={sidebarIsCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                title={sidebarIsCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                aria-expanded={!sidebarIsCollapsed}
                aria-controls="details-panel"
                onClick={() => {
                  setSidebarCollapsed(!sidebarIsCollapsed);
                  setSidebarRevealedBySelection(false);
                }}
              >
                {sidebarIsCollapsed ? (
                  <PanelRightOpen size={19} aria-hidden="true" />
                ) : (
                  <PanelRightClose size={19} aria-hidden="true" />
                )}
              </button>
              <button
                className="icon-button mobile-menu"
                aria-label={mobilePanelIsOpen ? 'Close details' : 'Open details'}
                title={mobilePanelIsOpen ? 'Close details' : 'Open details'}
                aria-expanded={mobilePanelIsOpen}
                aria-controls="details-panel"
                onClick={() => {
                  setMobilePanel(!mobilePanelIsOpen);
                  setSidebarRevealedBySelection(false);
                }}
              >
                {mobilePanelIsOpen ? <X size={19} /> : <Menu size={19} />}
              </button>
            </div>
          </header>
          <div className="editor-drive-status">
            <DriveSyncStatus
              key={tree?.id}
              view={tree ? syncViews[tree.id] : undefined}
              link={activeDriveLink}
              treeName={tree?.name}
              onSyncEnabledChange={
                tree && activeDriveLink
                  ? (enabled) => driveSync.setSyncEnabled(tree.id, enabled)
                  : undefined
              }
              onReview={() => setConflictTreeId(tree?.id || null)}
              onRetry={() => {
                if (tree) void driveSync.retry(tree.id).catch(showError);
              }}
            />
          </div>
          {restoreWarnings.length > 0 && (
            <div className="export-feedback" role="alert">
              <p>
                Incomplete Drive copy: portraits could not be restored for{' '}
                {restoreWarnings.map((warning) => warning.name || warning.personId).join(', ')}.{' '}
                Overwriting the original backup is blocked. Duplicate local edits for safekeeping,
                delete the linked local copy, and reopen the remaining Drive card to download again,
                then choose Save to Drive on a Workspace duplicate if you want a separate backup.
              </p>
            </div>
          )}
          <div className={`editor-layout ${sidebarIsCollapsed ? 'sidebar-collapsed' : ''}`}>
            <div
              className="canvas-wrap"
              ref={canvasRef}
              onPointerDownCapture={(event) => {
                if (
                  event.shiftKey &&
                  event.button === 0 &&
                  event.target instanceof Element &&
                  event.target.classList.contains('react-flow__pane')
                ) {
                  // Stop native text selection before it can extend from the sidebar.
                  window.getSelection()?.removeAllRanges();
                  event.preventDefault();
                }
              }}
            >
              <div className="canvas-topbar">
                <div className="canvas-label">
                  <span className="canvas-label-dot" /> FAMILY CANVAS
                  {home && (
                    <span className="canvas-home" title={`Home: ${displayName(home)}`}>
                      <Home size={13} aria-hidden="true" />
                      <span>Home: {displayName(home)}</span>
                    </span>
                  )}
                  {canvasView && (
                    <span className="canvas-view">
                      <span role="status">
                        {canvasView.focus
                          ? `${canvasView.focus.mode === 'ancestors' ? 'Ancestors' : 'Descendants'} of ${displayName(tree?.people.find((p) => p.id === canvasView.focus?.personId))}`
                          : 'Collapsed branches'}
                        {` · ${canvasView.hiddenCount} hidden`}
                      </span>
                      <button type="button" className="canvas-view-clear" onClick={clearView}>
                        Show everyone
                      </button>
                    </span>
                  )}
                </div>
                <div className="canvas-tools">
                  <button
                    className="icon-button"
                    onClick={undo}
                    disabled={!history.current.length}
                    title="Undo"
                    aria-label="Undo"
                  >
                    <Undo2 size={18} />
                  </button>
                  <button
                    className="icon-button"
                    onClick={redo}
                    disabled={!future.current.length}
                    title="Redo"
                    aria-label="Redo"
                  >
                    <Redo2 size={18} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    disabled={!home}
                    aria-label="Center on home person"
                    aria-describedby={!home ? 'center-home-help' : undefined}
                    title={
                      home
                        ? `Center on ${home.name || 'home person'}`
                        : 'Set a home person in person details to center on them'
                    }
                    onClick={() => {
                      const current = treeRef.current;
                      const id = current?.homePersonId;
                      if (!id) return;
                      if (canvasView && !canvasView.visible.has(id)) {
                        setTreeView(null);
                        setPendingCenter({ treeId: current.id, personId: id });
                      } else centerPerson(id);
                    }}
                  >
                    <Home size={18} aria-hidden="true" />
                  </button>
                  {!home && (
                    <span id="center-home-help" className="sr-only">
                      Set a home person in person details to center on them.
                    </span>
                  )}
                  <button
                    type="button"
                    className="button subtle"
                    onClick={arrangeCanvas}
                    disabled={(tree?.people.length ?? 0) < 2}
                    title="Automatically arrange the tree by generation"
                  >
                    <Network size={16} aria-hidden="true" />
                    Arrange
                  </button>
                  <button className="button subtle" onClick={fitTree} ref={fitButtonRef}>
                    Fit tree
                  </button>
                  <button
                    type="button"
                    ref={healthButtonRef}
                    className="button subtle tree-check-toggle"
                    aria-expanded={healthOpen}
                    aria-controls={healthOpen ? 'tree-check' : undefined}
                    aria-label={`Check tree${healthProblems ? `, ${healthProblems} possible ${healthProblems === 1 ? 'problem' : 'problems'}` : ''}`}
                    title="Check the tree for date and relationship problems"
                    onClick={() => setHealthOpen((open) => !open)}
                  >
                    <ListChecks size={16} aria-hidden="true" />
                    <span className="tree-check-toggle-label">Check</span>
                    {healthProblems > 0 && (
                      <span className="tree-check-badge" aria-hidden="true">
                        {healthProblems > 99 ? '99+' : healthProblems}
                      </span>
                    )}
                  </button>
                </div>
              </div>
              {healthOpen && tree && (
                <TreeHealthPanel
                  issues={healthIssues}
                  onShow={showIssue}
                  onFix={fixIssue}
                  onClose={() => {
                    setHealthOpen(false);
                    healthButtonRef.current?.focus();
                  }}
                />
              )}
              {tree && (
                <ReactFlow
                  nodes={canvas.nodes}
                  edges={canvas.edges}
                  nodeTypes={nodeTypes}
                  edgeTypes={edgeTypes}
                  forceColorMode="dark"
                  elevateEdgesOnSelect={false}
                  connectionMode={ConnectionMode.Loose}
                  onNodesChange={onAlignedNodesChange}
                  onSelectionChange={onSelectionChange}
                  onConnect={connect}
                  onNodeDragStart={() => {
                    movingRef.current = true;
                  }}
                  onNodeDragStop={(_, node, movedNodes) =>
                    saveMovedNodes(movedNodes.length ? movedNodes : [node])
                  }
                  onSelectionDragStart={() => {
                    movingRef.current = true;
                  }}
                  onSelectionDragStop={(_, movedNodes) => saveMovedNodes(movedNodes)}
                  onMoveEnd={onViewportEnd}
                  onInit={(instance) => {
                    flowRef.current = instance;
                  }}
                  onEdgeClick={(_, edge) => {
                    if (edge.type === 'family') {
                      if (!edge.data?.childId) return;
                      selectPerson(String(edge.data.childId));
                      return;
                    }
                    selectPartner(edge.id);
                  }}
                  onPaneClick={() => {
                    setSelectedId(null);
                    setSelectedRelationId(null);
                  }}
                  defaultViewport={tree.viewport}
                  minZoom={0.05}
                  maxZoom={2}
                  fitView={fitViewOnOpen.current}
                  fitViewOptions={{ padding: '10%', maxZoom: 1.1 }}
                  nodesDraggable
                  elementsSelectable
                  multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
                  selectionOnDrag={false}
                  deleteKeyCode={null}
                  proOptions={{ hideAttribution: false }}
                >
                  <Background color="var(--border)" gap={24} size={1} />
                  <AlignmentGuides guides={alignmentGuides} />
                  <Controls position="bottom-left" showInteractive={false} />
                </ReactFlow>
              )}
              {!tree?.people.length && (
                <div className="canvas-empty">
                  <div className="empty-symbol">✳</div>
                  <h2>Start with someone you know.</h2>
                  <p>
                    Every family tree begins with one person. You can always add more branches
                    later.
                  </p>
                  <button className="button primary" onClick={() => addPerson()}>
                    Add first person <ArrowRight size={16} />
                  </button>
                </div>
              )}
              <button className="floating-add" data-dialog-fallback onClick={() => addPerson()}>
                <Plus size={19} /> Add person
              </button>
              <div className="canvas-tip">
                <CircleHelp size={15} /> Drag cards to arrange · connect handles to link relatives
              </div>
            </div>
            <aside
              id="details-panel"
              aria-label="Tree details"
              className={`details-panel ${mobilePanelIsOpen ? 'open' : ''}`}
            >
              {selected ? (
                <PersonEditor
                  key={`${tree!.id}-${selected.id}`}
                  person={selected}
                  home={home}
                  kinship={kinships.get(selected.id)}
                  onSetHome={(id) => apply((t) => setHomePerson(t, id))}
                  dates={dateDrafts[selected.id] || selected}
                  onDatesChange={(changes) => editLifeDates(selected.id, changes)}
                  relations={tree!.relations}
                  people={tree!.people}
                  onChange={(p) => apply((t) => updatePerson(t, p))}
                  onPortraitChange={(portrait) => {
                    const current = treeRef.current;
                    if (current?.id !== tree!.id || selectedId !== selected.id) return;
                    apply((t) => {
                      const person = t.people.find((p) => p.id === selected.id);
                      return person ? updatePerson(t, { ...person, portrait }) : t;
                    });
                  }}
                  onDelete={() => deletePeople(selectedPersonIds)}
                  deleteCount={selectedPersonIds.length}
                  onAddRelative={addPerson}
                  onConnectTo={connectFromPanel}
                  onRemoveRelation={(id) => apply((t) => removeRelation(t, id))}
                  onUpdateRelation={(relation) => apply((t) => updateRelation(t, relation))}
                  view={{
                    focus:
                      canvasView?.focus?.personId === selected.id ? canvasView.focus.mode : null,
                    collapsed: !!canvasView && !!treeView?.collapsed.includes(selected.id),
                    pathShown: !!kinshipPath && !compareId,
                  }}
                  comparison={{
                    other: tree!.people.find((p) => p.id === compareId) || null,
                    kinship: compared?.kinship,
                    reverse: compared?.reverse,
                    pathShown: !!kinshipPath && !!compareId,
                  }}
                  onCompare={(otherId) =>
                    setComparison({
                      treeId: tree!.id,
                      personId: selected.id,
                      alongside: selectedAlongside,
                      otherId,
                    })
                  }
                  onFocus={(mode) =>
                    changeView(
                      (view) => ({ ...view, focus: mode && { personId: selected.id, mode } }),
                      true,
                    )
                  }
                  onToggleCollapse={() =>
                    changeView((view) => ({
                      ...view,
                      collapsed: view.collapsed.includes(selected.id)
                        ? view.collapsed.filter((id) => id !== selected.id)
                        : [...view.collapsed, selected.id],
                    }))
                  }
                  onClose={() => {
                    setSelectedId(null);
                  }}
                />
              ) : selectedRelation ? (
                <RelationshipEditor
                  relation={selectedRelation}
                  people={tree!.people}
                  onChange={(relation) => apply((t) => updateRelation(t, relation))}
                  onDelete={() => {
                    apply((t) => removeRelation(t, selectedRelation.id));
                    setSelectedRelationId(null);
                  }}
                  onClose={() => setSelectedRelationId(null)}
                />
              ) : (
                <div className="panel-welcome">
                  <div className="panel-welcome-icon">
                    <Heart size={26} />
                  </div>
                  <p className="eyebrow">YOUR FAMILY TREE</p>
                  <h2>Stories take shape together.</h2>
                  <p>Select a person to add details, photos, and relationships.</p>
                  <button className="button primary" onClick={() => addPerson()}>
                    <Plus size={16} /> Add a person
                  </button>
                  <div className="panel-hint">
                    <span>TIP</span> Top and bottom handles connect parents and children. Drag a
                    heart to a child to connect both parents. Side handles connect partners. Other
                    connections can be assigned a relationship later.
                  </div>
                </div>
              )}
            </aside>
          </div>
          <div className="editor-footer">
            <span>
              {saveState === 'draft' ? 'Temporary tree' : 'Stored in this browser'} ·{' '}
              <button disabled={exports.feedback.status === 'pending'} onClick={downloadJson}>
                Download a backup
              </button>
            </span>
            <span className="editor-footer-developer">
              &copy; 2026 {import.meta.env.PUBLIC_DEVELOPER_NAME}
            </span>
            <a
              className="editor-footer-github"
              href={import.meta.env.PUBLIC_REPOSITORY_URL}
              target="_blank"
              rel="noreferrer"
              aria-label="GitHub repository"
            >
              <GitHubIcon size={13} /> GitHub
            </a>
            <span>
              {tree?.people.length || 0} people · {tree?.relations.length || 0} connections
            </span>
          </div>
        </div>
      )}
      {conflictTreeId &&
        syncViews[conflictTreeId]?.conflict &&
        syncViews[conflictTreeId].link.syncEnabled !== false &&
        syncViews[conflictTreeId].syncChange === undefined && (
          <DriveConflictDialog
            name={library.find((item) => item.id === conflictTreeId)?.name || 'Family tree'}
            conflict={syncViews[conflictTreeId].conflict!}
            onClose={() => setConflictTreeId(null)}
            onResolve={async (action, reviewed) => {
              await saveNow(true);
              if (action === 'local') {
                const result = await driveSync.manualSave(conflictTreeId, undefined, reviewed);
                await refreshLibrary();
                return !!result;
              }
              const replacement = await driveSync.useDrive(conflictTreeId, reviewed);
              if (replacement && treeRef.current?.id === replacement.id) {
                treeRef.current = replacement;
                await openTree(replacement.id);
              }
              await refreshLibrary();
              return !!replacement;
            }}
          />
        )}
      {treeAction && (
        <TreeActionDialog
          action={treeAction}
          onSubmit={submitTreeAction}
          onClose={() => setTreeAction(null)}
        />
      )}
      {deletion.action && (
        <WorkspaceDeletionDialog
          action={deletion.action}
          driveConnected={driveWorkspace.connection === 'connected'}
          onSubmit={deletion.submit}
          onClose={deletion.close}
        />
      )}
      <Toaster id="operation-toasts" />
    </>
  );
}
