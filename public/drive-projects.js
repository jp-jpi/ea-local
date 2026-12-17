const $ = id => document.getElementById(id);
export function usesDriveFolder(workspace, drive) {
  if (!workspace?.folder || !drive?.root) return false;
  const normalize = value => value.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
  const root = normalize(drive.root), folder = normalize(workspace.folder); return folder === root || folder.startsWith(`${root}/`);
}
export function createDriveProjects({ getWorkspace, getProjects, getBusy, runAction, refreshList, openNewProject }) {
  let copyFile, copyRevision;
  function refresh() {
    const drive = getProjects().drive, busy = getBusy(), workspace = getWorkspace();
    $('driveProjectStatus').textContent = drive?.message || 'Google Drive storage is available in the desktop application.';
    $('driveRootPath').textContent = drive?.root || ''; $('driveRootPath').hidden = !drive?.root;
    $('driveSyncHelp').textContent = drive?.sync || 'Choose a synced folder in Google Drive for desktop. Local saving and cloud transfer are separate.';
    $('newDriveProject').disabled = busy || !drive?.available;
    $('copyDriveProject').disabled = busy || !workspace || !drive?.available || usesDriveFolder(workspace, drive);
    $('openDriveDesktop').disabled = busy || !drive || drive.desktop?.installed === false;
    $('chooseDriveRoot').disabled = busy || !drive; $('refreshDriveProjects').disabled = busy || !drive;
    $('projectStorageDrive').disabled = !drive?.available;
    const useDrive = $('projectStorage').value === 'google-drive';
    $('projectLocationHelp').textContent = useDrive ? drive?.available ? `The new project folder will be created in ${drive.root}. Google Drive for desktop handles cloud sync.` : 'Choose an available synced folder in Projects before creating a Drive project.' : 'The next step opens a Windows folder chooser. A new folder with the project name will be created inside it.';
    $('createProject').textContent = useDrive ? 'Create in Drive folder' : 'Choose folder & create';
    $('createProject').disabled = busy || useDrive && !drive?.available;
    for (const id of ['driveCopyName', 'driveCopyLinkedFiles', 'driveCopyCancel', 'driveCopySubmit']) $(id).disabled = busy;
    $('driveActiveNotice').hidden = !usesDriveFolder(workspace, drive);
  }
  async function action(name, message) {
    try { await runAction(name, {}, { message }); refresh(); } catch (error) { $('driveProjectStatus').textContent = error.message; }
  }
  $('chooseDriveRoot').addEventListener('click', () => action('drive-folder', 'Drive projects folder selected. Google Drive for desktop manages cloud sync.'));
  $('openDriveDesktop').addEventListener('click', () => action('drive-desktop', 'Google Drive for desktop opened. Finish its sign-in if requested.'));
  $('refreshDriveProjects').addEventListener('click', async () => { try { await refreshList(); } catch (error) { $('driveProjectStatus').textContent = error.message; } });
  $('newDriveProject').addEventListener('click', () => openNewProject('google-drive'));
  $('projectStorage').addEventListener('change', refresh);
  $('copyDriveProject').addEventListener('click', () => {
    const workspace = getWorkspace(); if (!workspace || !getProjects().drive?.available) return;
    copyFile = workspace.files.project; copyRevision = workspace.revision;
    $('driveCopyProject').textContent = workspace.project.name; $('driveCopySource').textContent = workspace.folder; $('driveCopyDestination').textContent = getProjects().drive.root;
    $('driveCopyName').value = workspace.project.name; $('driveCopyLinkedFiles').checked = true; $('driveCopyError').textContent = '';
    $('projectsDialog').close(); $('driveCopyDialog').showModal(); $('driveCopyName').focus();
  });
  $('driveCopyCancel').addEventListener('click', () => $('driveCopyDialog').close());
  $('driveCopyDialog').addEventListener('cancel', event => { if (getBusy()) event.preventDefault(); });
  $('driveCopyForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (getWorkspace()?.files.project !== copyFile) { $('driveCopyError').textContent = 'The selected project changed. Reopen the copy window.'; return; }
    try {
      const result = await runAction('copy-to-drive', { expectedRevision: copyRevision, folderName: $('driveCopyName').value, includeLinkedFiles: $('driveCopyLinkedFiles').checked }, { clearChat: true, message: 'Project copied and opened in the Drive folder. Google Drive for desktop handles upload.' });
      if (result?.workspace) $('driveCopyDialog').close();
    } catch (error) { $('driveCopyError').textContent = error.message; }
  });
  return { refresh };
}
