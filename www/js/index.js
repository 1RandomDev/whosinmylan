const tableOnline = document.querySelector('#tableOnline tbody');
const tableOffline = document.querySelector('#tableOffline tbody');
const numDevicesOnline = document.getElementById('numDevicesOnline');
const numDevicesOffline = document.getElementById('numDevicesOffline');
const logoutBtn = document.getElementById('logoutBtn');
const searchInput = document.getElementById('searchInput');
const searchClearBtn = document.getElementById('searchClearBtn');
const addDeviceModal = document.querySelector('#addDeviceModal');
const addDeviceForm = document.querySelector('#addDeviceModal form');
const addDeviceFormButton = document.querySelector('#addDeviceModal form button[type="submit"]');
const exportImportModal = document.getElementById('exportImportModal');
const inputDevicesUpload = document.getElementById('inputDevicesUpload');
const settingsModal = document.getElementById('settingsModal');
const deleteModal = document.getElementById('deleteModal');
const toastContainer = document.getElementById('toastContainer');
const rescanBtn = document.getElementById('rescanBtn');
const interfaceSelect = document.getElementById('interfaceSelect');
const timeFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'short', timeStyle: 'medium' });
let devices;
let deleteDevice, deleteDeviceEntry, scanInProgress, interfaces, selectedInterface;
let sortState = {
    online: { field: 'ip', order: 'asc' },
    offline: { field: 'last_seen', order: 'desc' }
};
let searchTerm = '';
let refreshPending = false;
let deviceChangeCounter = 0;
const pendingDeviceChanges = new Set();

const urlParams = new URLSearchParams(window.location.search);
const highlightDevice = urlParams.get('highlight');
let settings = {
    macAddressFormat: "1"
};

Object.assign(settings, JSON.parse(window.localStorage.getItem('wiml_settings')));
settingsModal.querySelectorAll('.settingsOption').forEach(element => {
    const currentValue = settings[element.dataset.settingsId];
    if(currentValue) {
        switch(element.nodeName) {
            case 'SELECT':
                element.querySelectorAll('option').forEach(option => {
                    if(option.value == currentValue) option.selected = true;
                });
                break;
            default:
                element.value = currentValue;
        }
    }
    element.addEventListener('change', () => {
        settings[element.dataset.settingsId] = element.value;
        window.localStorage.setItem('wiml_settings', JSON.stringify(settings));
        updateDeviceList();
    });
});

(async () => {
    interfaces = await fetch('/api/interfaces');
    if(!interfaces.ok) throw new Error('Request failed with status: '+res.status);
    interfaces = await interfaces.json();
    selectedInterface = urlParams.has('if') ? urlParams.get('if') : interfaces[0];
    if(interfaces.length > 1) {
        let html = '';
        interfaces.forEach(intf => {
            html +=
                `<input onclick="switchInterface('${intf}');" type="radio" class="btn-check" name="ifSel" id="ifSel-${intf}" autocomplete="off" ${intf == selectedInterface ? 'checked' : ''}>
                 <label class="btn btn-outline-warning" for="ifSel-${intf}">${intf}</label>`;
        });
        html +=
            `<input onclick="switchInterface('');" type="radio" class="btn-check" name="ifSel" id="ifSel-all" autocomplete="off" ${selectedInterface == '' ? 'checked' : ''}>
             <label class="btn btn-outline-warning" for="ifSel-all">Alle Interfaces</label>`;
        interfaceSelect.innerHTML = html;
        interfaceSelect.classList.remove('d-none');
    }

    updateDeviceList();
    setInterval(() => {
        updateDeviceList();
    }, 60000);
})();

async function updateDeviceList() {
    // Wait for device changes that are still being sent, so the fetched list already contains them
    await Promise.allSettled(pendingDeviceChanges);
    const changeCounterBefore = deviceChangeCounter;

    const res = await fetch('/api/device?if='+selectedInterface);
    if(res.ok) {
        const newDevices = await res.json();

        // Re-rendering while a name is being edited would discard the typed text, and a device changed
        // during the request would be shown with its old values. Refresh again once that is done instead.
        if(isEditingDeviceName() || deviceChangeCounter != changeCounterBefore) {
            refreshPending = true;
            return;
        }
        refreshPending = false;
        devices = newDevices;

        applySortToDevices('online');
        applySortToDevices('offline');

        renderTable('online');
        renderTable('offline');
        updateDeviceCount();

        updateSortIndicators('online');
        updateSortIndicators('offline');
        
        if(highlightDevice) {
            const element = document.querySelector(`.device[data-id="${highlightDevice}"]`);
            if(element) element.scrollIntoView({block:'center'});
        }
    }
}

function switchInterface(intf) {
    selectedInterface = intf;
    updateDeviceList();
}

async function toggleKnown(button, deviceId) {
    let device = devices.online.find(dev => dev.id == deviceId);
    if(!device) device = devices.offline.find(dev => dev.id == deviceId);
    device.known = 1-device.known;

    await updateDevice(device, 'POST');
    button.classList.remove('btn-success');
    button.classList.remove('btn-warning');
    button.classList.add(device.known ? 'btn-success' : 'btn-warning');
    button.innerText = device.known ? 'Yes' : 'No';
}

function promptDeleteDevice(button, deviceId) {
    deleteDeviceEntry = button.parentElement.parentElement;
    deleteDevice = devices.online.find(dev => dev.id == deviceId);
    if(!deleteDevice) deleteDevice = devices.offline.find(dev => dev.id == deviceId);

    deleteModal.querySelector('.deviceName').innerText = deleteDevice.name;
    deleteModal.querySelector('.deviceIp').innerText = deleteDevice.ip;
    deleteModal.querySelector('.deviceMac').innerText = deleteDevice.mac;
    new bootstrap.Modal(deleteModal).show();
}
deleteModal.querySelector('.deleteBtn').addEventListener('click', async () => {
    await updateDevice(deleteDevice, 'DELETE');
    deleteDeviceEntry.remove();
    showToast({
        message: `Deleted device <b>${deleteDevice.name}</b>`,
        type: 'danger'
    });
});

function editDevice(input, deviceId, value) {
    let device = devices.online.find(dev => dev.id == deviceId);
    if(!device) device = devices.offline.find(dev => dev.id == deviceId);
    device[value] = input.value;
    device.changedField = value;

    updateDevice(device, 'POST');
}

addDeviceForm.addEventListener('submit', async event => {
    event.preventDefault();
    if(!addDeviceForm.checkValidity()) return;

    const data = new FormData(addDeviceForm);
    const device = {
        name: data.get('name'),
        mac: data.get('mac').toLowerCase().replace(/-/g, ':'),
        ip: '0.0.0.0',
        hw: '-',
        last_seen: -1,
        known: data.get('known') ? 1 : 0,
        if: selectedInterface || interfaces[0]
    }
    
    await updateDevice(device, 'PUT');
    showToast({
        message: `Added device <b>${device.name}</b>`,
        type: 'success'
    });
    bootstrap.Modal.getInstance(addDeviceModal).hide();
    addDeviceForm.reset();
    updateDeviceList();
});
addDeviceForm.addEventListener('input', () => {
    addDeviceFormButton.disabled = !addDeviceForm.checkValidity();
});

async function updateDevice(device, method) {
    deviceChangeCounter++;
    const request = fetch('/api/device', {
        method: method,
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(device)
    });
    pendingDeviceChanges.add(request);
    try {
        const res = await request;
        if(!res.ok) throw new Error('Unable to update device.');
    } finally {
        pendingDeviceChanges.delete(request);
        runPendingRefresh();
    }
}

function isEditingDeviceName() {
    const element = document.activeElement;
    return element?.classList.contains('name') && element.closest('.device') != null;
}

function runPendingRefresh() {
    if(refreshPending && !isEditingDeviceName()) updateDeviceList();
}

// Catch up on refreshes that were skipped while a device name was being edited
tableOnline.addEventListener('focusout', runPendingRefresh);
tableOffline.addEventListener('focusout', runPendingRefresh);

inputDevicesUpload.addEventListener('change', async () => {
    const formData = new FormData();
    formData.append('file', inputDevicesUpload.files[0]);

    let res = await fetch('/api/import/devices?if='+selectedInterface, {
        method: 'POST',
        body: formData
    });
    if(res.ok) {
        res = await res.json();
        updateDeviceList();
        bootstrap.Modal.getInstance(exportImportModal).hide();
        inputDevicesUpload.value = '';
        showToast({
            message: `Import complete. New: <b>${res.imported}</b> Updated: <b>${res.updated}</b>`,
            type: 'success'
        });
    }
});

rescanBtn.addEventListener('click', async () => {
    if(scanInProgress) return;
    scanInProgress = true;
    rescanBtn.querySelector('.spinner').classList.remove('d-none');
    try {
        let res = await fetch('/api/rescan?if='+selectedInterface);
        if(!res.ok) throw new Error('Request failed with status: '+res.status);
        res = await res.json();
        showToast({
            message: `Scan complete, found <b>${res.newDeviceCount}</b> new devices`,
            type: 'success'
        });
        updateDeviceList();
    } catch(err) {
        console.error(err);
    }
    scanInProgress = false;
    rescanBtn.querySelector('.spinner').classList.add('d-none');
});

if(document.cookie.includes('token=')) logoutBtn.classList.remove('d-none');
logoutBtn.addEventListener('click', async event => {
    event.preventDefault();
    const res = await fetch('/api/logout', {
        method: 'POST'
    });
    if(res.ok) {
        window.location.replace('/login.html');
    }
});

function ip2int(ip) {
    return ip.split('.').reduce((acc, byte) => acc + byte.padStart(3, 0), '');
}

function formatMacAddress(mac) {
    switch(settings.macAddressFormat) {
        case "1":
            return mac.toUpperCase();
        case "2":
            return mac.toLowerCase();
        case "3":
            return mac.toUpperCase().replace(/:/g, '-');
    }
}

function showToast(data) {
    let toastElement = document.createElement('template');
    toastElement.innerHTML =
        `<div class="toast align-items-center border-0 mb-2 text-bg-${data.type || 'secondary'}">
            <div class="d-flex">
                <div class="toast-body">
                    ${data.message}
                </div>
                <button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast"></button>
            </div>
        </div>`;
    toastElement = toastElement.content.firstChild;
    toastElement.addEventListener('hidden.bs.toast', () => toastElement.remove());
    toastContainer.appendChild(toastElement);
    new bootstrap.Toast(toastElement).show();
}

function sortDevices(tableType, field) {
    const currentSort = sortState[tableType];
    if(currentSort.field === field) {
        currentSort.order = currentSort.order === 'asc' ? 'desc' : 'asc';
    } else {
        currentSort.field = field;
        currentSort.order = 'asc';
    }

    applySortToDevices(tableType);
    updateSortIndicators(tableType);
    renderTable(tableType);
}

function applySortToDevices(tableType) {
    const currentSort = sortState[tableType];
    const deviceArray = devices[tableType];
    
    deviceArray.sort((a, b) => {
        let aVal = a[currentSort.field];
        let bVal = b[currentSort.field];
        
        if(currentSort.field === 'ip') {
            aVal = ip2int(aVal);
            bVal = ip2int(bVal);
        } else if(currentSort.field === 'known') {
            aVal = aVal || 0;
            bVal = bVal || 0;
        }

        let result = 0;
        if(typeof aVal === 'string') {
            result = aVal.localeCompare(bVal);
        } else {
            result = aVal - bVal;
        }
        
        return currentSort.order === 'asc' ? result : -result;
    });
}

function getFilteredDevices(tableType) {
    if(!searchTerm.trim()) {
        return devices[tableType];
    }
    
    const searchLower = searchTerm.toLowerCase();
    const searchMac = searchLower.replace(/-/g, ':');
    return devices[tableType].filter(device => {
        const name = device.name.toLowerCase();
        const ip = device.ip.toLowerCase();
        const mac = device.mac.toLowerCase();
        const hw = device.hw.toLowerCase();
        
        return name.includes(searchLower) || 
               ip.includes(searchLower) || 
               mac.includes(searchMac) ||
               hw.includes(searchLower);
    });
}

function updateDeviceCount() {
    numDevicesOnline.innerText = getFilteredDevices('online').length;
    numDevicesOffline.innerText = getFilteredDevices('offline').length;
}

function renderTable(tableType) {
    const tbody = tableType === 'online' ? tableOnline : tableOffline;
    const filteredDevices = getFilteredDevices(tableType);
    
    tbody.innerHTML = '';
    filteredDevices.forEach(device => {
        const deviceElement = document.createElement('template');
        if(tableType === 'online') {
            deviceElement.innerHTML =
                `<tr class="device ${highlightDevice == device.id ? 'highlight' : ''}" data-id="${device.id}">
                    <td><input class="form-control name" type="text" value="${device.name}" onchange="editDevice(this, ${device.id}, 'name');"></td>
                    <td class="text-nowrap"><a target="_blank" href="http://${device.ip}/">${device.ip}</a></td>
                    <td class="text-nowrap">${formatMacAddress(device.mac)}</td>
                    <td class="w-25">${device.hw}</td>
                    <td><button class="btn btn-${device.known ? 'success' : 'warning'} known-btn" onclick="toggleKnown(this, ${device.id});">${device.known ? 'Yes' : 'No'}</button></td>
                    <td><button class="btn btn-danger p-2" onclick="promptDeleteDevice(this, ${device.id});"><img height="20" width="20" src="img/delete.svg"></button></td>
                </tr>`;
        } else {
            deviceElement.innerHTML =
                `<tr class="device ${highlightDevice == device.id ? 'highlight' : ''}" data-id="${device.id}">
                    <td><input class="form-control name" type="text" value="${device.name}" onchange="editDevice(this, ${device.id}, 'name');"></td>
                    <td class="text-nowrap">${device.ip}</td>
                    <td class="text-nowrap">${formatMacAddress(device.mac)}</td>
                    <td class="w-25">${device.hw}</td>
                    <td>${device.last_seen == -1 ? 'Never' : timeFormat.format(device.last_seen)}</td>
                    <td><button class="btn btn-${device.known ? 'success' : 'warning'} known-btn" onclick="toggleKnown(this, ${device.id});">${device.known ? 'Yes' : 'No'}</button></td>
                    <td><button class="btn btn-danger p-2" onclick="promptDeleteDevice(this, ${device.id});"><img height="20" width="20" src="img/delete.svg"></button></td>
                </tr>`;
        }
        tbody.appendChild(deviceElement.content.firstChild);
    });
}

function updateSortIndicators(tableType) {
    const tableSelector = tableType === 'online' ? '#tableOnline' : '#tableOffline';
    const table = document.querySelector(tableSelector);
    const headers = table.querySelectorAll('th[data-sort]');
    const currentSort = sortState[tableType];
    
    headers.forEach(header => {
        header.classList.remove('sort-asc', 'sort-desc');
        if(header.dataset.sort === currentSort.field) {
            header.classList.add(`sort-${currentSort.order}`);
        }
    });
}

document.querySelectorAll('#tableOnline th[data-sort]').forEach(header => {
    header.addEventListener('click', () => sortDevices('online', header.dataset.sort));
});
document.querySelectorAll('#tableOffline th[data-sort]').forEach(header => {
    header.addEventListener('click', () => sortDevices('offline', header.dataset.sort));
});

searchInput.addEventListener('input', (e) => {
    searchTerm = e.target.value;
    searchClearBtn.classList.toggle('d-none', !searchTerm);
    renderTable('online');
    renderTable('offline');
    updateDeviceCount();
});

searchClearBtn.addEventListener('click', () => {
    searchInput.value = '';
    searchInput.dispatchEvent(new Event('input'));
    searchInput.focus();
});
