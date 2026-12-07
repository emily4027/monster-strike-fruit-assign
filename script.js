document.addEventListener('DOMContentLoaded', () => {

    // =====================================================
    // 檔案結構
    //   1. 設定與常數 (新增功能時，先看這裡有沒有可改的設定)
    //   2. 工具函式
    //   3. DOM 快取與全域狀態
    //   4. 存檔：LocalStorage / 雲端 / 存檔槽位
    //   5. 初始化與 Firebase 登入流程
    //   6. Modal (提示 / 確認 / 輸入)
    //   7. 資料計算 (純函式，不碰 DOM)
    //   8. 果實轉移
    //   9. 渲染
    //  10. 事件綁定 (所有按鈕事件集中在 bindEvents)
    //
    //  新增資料欄位：只要把欄位名稱加進 DATA_FIELDS 與 createDefaultState，
    //  存檔、讀檔、備份、重置、切換存檔都會自動處理。
    //  資料有變動時，一律呼叫 commit() (= 存檔 + 重新渲染)。
    // =====================================================


    // =====================================================
    // 1. 設定與常數
    // =====================================================
    const BANK_SLOTS = 7;            // 固定 7 個鳥籠
    const FRUITS_PER_CHAR = 4;       // 每個角色 4 顆果實
    const MOBILE_TAB_KEY = 'fruit_mobile_tab';   // 手機分頁停在哪一頁 (只記在這台裝置)
    const SHOW_FOURTH_KEY = 'fruit_show_fourth'; // 是否顯示果實 4 (只記在這台裝置，不進存檔)
    const CHARACTER_ROSTER_URL = '/monster-strike-gacha-data/characters.json';   // 角色名冊 (名稱顯示用)
    const SEARCH_DEBOUNCE_MS = 300;  // 搜尋輸入延遲

    const USER_CACHE_KEY = 'fruit_user_cache_v1';
    const DATA_CACHE_PREFIX = 'fruit_data_cache_';
    const DEFAULT_SLOT_LIST = ['default', 'slot2', 'slot3', 'slot4'];
    const {
        createStore, migrateLegacyStorage, DATA_FIELDS, LOCAL_SLOT_LIST_KEY, LOCAL_SLOT_NAMES_KEY,
        LAST_SELECTED_SLOT_KEY, GACHA_SHOW_DATE_KEY, LEGACY_INVENTORY_KEY
    } = FruitStorage;
    const {
        versionOf, isSameVersion, sameContent, isKnownVersion, decideDraft, pickNewest, appendAttempt, createDraftStore
    } = FruitDrafts;
    const ownedSlot = window.FruitOwnedSlot;
    const O = window.MSOwned;
    const SLOT_FIELDS = [...DATA_FIELDS, ...ownedSlot.fields, 'ownedMigrationDeferred'];
    const OWNED_SLOT_KEY = 'ownedSlot';
    const SLOT_LIST_DOC = 'fruit_slots';                     // 雲端：所有裝置共用的存檔清單
    const SLOT_LIST_CACHE_PREFIX = 'fruit_slot_list_cache_'; // sessionStorage：雲端存檔清單快取

    // 懸浮工具箱：工具清單讀取工具箱的 tools.js (window.MS_TOOLS)，讀不到時保留 index.html 裡寫死的連結
    const THIS_TOOL_ID = 'fruit';   // 對應 tools.js 裡這個工具的 id

    const defaultFruits = {
        "同族": ["同族加擊", "同族加命擊", "同族加擊速"],
        "戰型": ["戰型加擊", "戰型加命擊", "戰型加擊速"],
        "擊種": ["擊種加擊", "擊種加命擊", "擊種加擊速"],
        "其他": ["將消", "兵消", "熱友", "速必"]
    };

    // 總覽頁面：左側「加擊類」包含哪些分類；其餘歸「其他類」
    const ATTACK_CATEGORIES = ['同族', '戰型', '擊種'];
    const OTHER_CATEGORY = '其他';

    // 快速分配組合 (按鈕 id 對應到果實清單)
    //   tag：套用組合時自動在角色名稱後加上的註記，例如「虹夏(同族)」
    const PRESETS = [
        { btnId: 'presetBtn1', fruits: ['同族加擊', '同族加命擊', '同族加擊速'], tag: '同族' },
        { btnId: 'presetBtn2', fruits: ['戰型加擊', '戰型加命擊', '戰型加擊速'], tag: '戰型' },
        { btnId: 'presetBtn3', fruits: ['擊種加擊', '擊種加命擊', '擊種加擊速'], tag: '擊種' },
        { btnId: 'presetBtn4', fruits: ['將消', '兵消', '速必'], tag: '雙削' }
    ];

    // 角色名稱最後的註記「(同族)」「（戰型）」…：只在果實分配使用，和抽卡統計比對名字時會先拿掉
    const CHARACTER_TAG_RE = new RegExp(`\\s*[(（](?:${PRESETS.map((p) => p.tag).join('|')})[)）]$`);
    const stripTag = (name) => String(name).replace(CHARACTER_TAG_RE, '');
    const tagOf = (name) => (String(name).match(CHARACTER_TAG_RE) || [''])[0];

    // 從抽卡統計匯入：讀取抽卡統計的資料 (只讀不寫)
    //   抽卡統計改了這些路徑 / 欄位 (account、notes、tag、date、event、id) 時，這邊也要一起改
    const GACHA_LOCAL_KEY = 'gachaRecords';          // localStorage：抽卡統計的本機紀錄 (同網域共用)
    const GACHA_CLOUD_DOC = ['data', 'gacha_records']; // 雲端：artifacts/{appId}/users/{uid}/data/gacha_records
    const GACHA_SKIP_TAGS = ['orb'];                 // 寶珠紀錄的「獲得角色」是數量，不是角色


    // =====================================================
    // 2. 工具函式
    // =====================================================
    const $ = (id) => document.getElementById(id);

    const cloneDefaultFruits = () => JSON.parse(JSON.stringify(defaultFruits));

    const createDefaultState = () => ({
        characters: [],
        fruitAssignments: {},
        fruitCategories: cloneDefaultFruits(),
        fruitObtained: {},
        bankAssignments: Array(BANK_SLOTS).fill(''),
        storageCharacters: [],
        storageAssignments: {},
        recordName: '',
        // 抽卡紀錄的匯入狀態：[{ rid: 紀錄 id, name: 抽卡角色名, linked: [{ n: 果實分配角色名, t: 'main'|'storage' }], trashed: 丟進垃圾桶的數量 }]
        gachaImports: [],
        gachaAccount: ''   // 上次選的抽卡帳號
    });

    const debounce = (func, wait) => {
        let timeout;
        return (...args) => {
            clearTimeout(timeout);
            timeout = setTimeout(() => func(...args), wait);
        };
    };

    // 跳脫 HTML 特殊字元 (自訂果實名稱含引號或 < > 時不會弄壞畫面)
    const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));

    // ---- 角色名稱顯示 (進化前／各階段／最終形態)：只換畫面文字，資料一律是原名 ----
    // display.js 或 pools.js 沒載入 (舊快取) 時照原名顯示
    const nameDisplay = window.FruitDisplay ? window.FruitDisplay.createNameDisplay(window.CharacterPools, escapeHtml) : null;
    const nameHtml = (name) => (nameDisplay ? nameDisplay.nameHtml(name) : escapeHtml(name));
    const nameText = (name) => (nameDisplay ? nameDisplay.nameText(name) : name);
    // 換模式時就地改字，不重畫表格 (重畫會補齊 state 的空欄位，也會打斷正在操作的選單)
    const namePainters = new WeakMap();   // 元素 → 重新寫字的函式
    const paintName = (el, paint) => { namePainters.set(el, paint); paint(); };
    const setNameCell = (el, id) => paintName(el, () => {
        const unit = ownedSlot.isOwned(state) && ownedUnits.get(id);
        const name = unit ? unit.name : characterLabel(id);
        if (nameDisplay && nameDisplay.shownName(name)) el.innerHTML = nameHtml(name) + escapeHtml(unit ? characterSuffix(unit) : '');
        else el.textContent = characterLabel(id);
    });
    const setNameMessage = (el, build) => paintName(el, () => { el.textContent = build(); });

    // 本機儲存包裝：隱私模式或容量滿時 localStorage 會丟例外，
    // 讀取失敗當作沒資料；寫入失敗提示一次，避免默默中斷流程
    let storageWarned = false;
    const getLocalStorage = () => localStorage;
    const store = createStore(getLocalStorage, (key, e) => {
        console.error('本機儲存失敗', key, e);
        if (storageWarned) return;
        storageWarned = true;
        customAlert('這台裝置無法存到本機（可能是隱私模式或空間已滿）。請登入雲端，或先「下載備份」保存資料。', '⚠️ 本機儲存失敗');
    });
    migrateLegacyStorage(getLocalStorage);

    // 登入後還沒存到雲端的修改，在這台裝置上的草稿。寫入失敗不走上面那則「請登入雲端」的提示
    // (已經登入了，文字不對)，由呼叫端依結果顯示自己的訊息
    const draftStore = createDraftStore(createStore(getLocalStorage, (key, e) => {
        console.error('[DRAFT] 草稿寫入失敗', key, e);
    }));

    // sessionStorage 寫入失敗 (配額滿、隱私模式) 不能讓存檔流程當成失敗，快取少一次無妨
    const safeSessionSet = (key, value) => {
        try { sessionStorage.setItem(key, value); } catch (e) { console.warn('[CACHE] sessionStorage 寫入失敗', key, e); }
    };

    // 沒被接住的非同步錯誤：第一次彈窗提示，之後只記在主控台（避免連續彈窗）
    let unexpectedErrorShown = false;
    window.addEventListener('unhandledrejection', (e) => {
        console.error('未處理的錯誤', e.reason);
        if (unexpectedErrorShown) return;
        unexpectedErrorShown = true;
        customAlert('發生未預期的錯誤，剛才的操作可能沒完成。請重新整理後確認資料，必要時先「下載備份」。', '⚠️ 發生錯誤');
    });

    const readJson = (key, fallback) => {
        try {
            const raw = store.get(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch (e) {
            return fallback;
        }
    };

    const readLocalSlotList = () => {
        const list = readJson(LOCAL_SLOT_LIST_KEY, null);
        return Array.isArray(list) ? list : [...DEFAULT_SLOT_LIST];
    };

    const addOption = (select, value, text) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = text;
        select.appendChild(option);
        return option;
    };
    // 角色選項：值 (value) 是原名，只有顯示的文字會換；build 用目前的名稱顯示組出文字
    const addNameOption = (select, value, build) => {
        const option = addOption(select, value, build());
        namePainters.set(option, () => { option.textContent = build(); });
    };

    // 中文輸入法選字時按的 Enter 不算 (isComposing / keyCode 229)
    const isEnterKey = (e) => e.key === 'Enter' && !e.isComposing && e.keyCode !== 229;

    const asObject = (value, fallback) =>
        (value && typeof value === 'object') ? value : fallback;


    // =====================================================
    // 3. DOM 快取與全域狀態
    // =====================================================
    const DOM = {
        mainTitle: $('mainTitle'),
        undoBtn: $('undoBtn'),
        redoBtn: $('redoBtn'),
        newCharacter: $('newCharacter'),
        characterCount: $('characterCount'),

        // 使用者資訊
        userInfo: $('user-info'),
        userAvatar: $('user-avatar'),
        userDisplayName: $('user-display-name'),
        logoutBtn: $('logout-btn'),
        loginBtn: $('google-login-btn'),

        // Tab
        tabBtns: document.querySelectorAll('.tab-btn'),
        tabContents: document.querySelectorAll('.tab-content'),

        // 總覽 / BANK
        attackFruitsOverview: $('attackFruitsOverview'),
        otherFruitsOverview: $('otherFruitsOverview'),
        bankFruitSelectors: $('bankFruitSelectors'),

        // 倉庫
        newStorageChar: $('newStorageChar'),
        addStorageCharBtn: $('addStorageChar'),
        searchStorageChar: $('searchStorageChar'),
        storageTableBody: $('storageTableBody'),
        storageCharCount: $('storageCharCount'),

        // 分配區
        fruitTableBody: $('fruitTableBody'),
        searchInput: $('searchCharacter'),
        filterModeCheckbox: $('filterModeCheckbox'),
        hideCompletedCheckbox: $('hideCompletedCheckbox'),
        showFourthMain: $('showFourthMain'),
        showFourthStorage: $('showFourthStorage'),
        fourthCountMain: $('fourthCountMain'),
        fourthCountStorage: $('fourthCountStorage'),
        presetCharacterSelect: $('presetCharacter'),
        uncompletedCharCount: $('uncompletedCharCount'),
        mobileTabs: $('mobileTabs'),
        mobileAssignCount: $('mobileAssignCount'),
        sortCharacterBy: $('sortCharacterBy'),

        // 存檔管理
        saveSlotSelect: $('saveSlotSelect'),
        renameSlotBtn: $('renameSlotBtn'),
        addSlotBtn: $('addSlotBtn'),
        deleteSlotBtn: $('deleteSlotBtn'),

        // Modal
        characterModal: $('characterModal'),
        characterListUl: $('characterList'),
        modalCharacterSearch: $('modalCharacterSearch'),
        deleteFruitModal: $('deleteFruitModal'),
        deleteFruitSelect: $('deleteFruitSelect'),
        alertModal: $('alertModal'),
        confirmModal: $('confirmModal'),
        inputModal: $('inputModal'),

        // 轉移 Modal
        fruitTransferModal: $('fruitTransferModal'),
        transferSourceMessage: $('transferSourceMessage'),
        transferTargetContainer: $('transferTargetContainer'),
        transferDestinationType: $('transferDestinationType'),
        transferTargetSelect: $('transferTargetSelect'),
        pullFruitModal: $('pullFruitModal'),
        pullFruitMessage: $('pullFruitMessage'),
        pullSourceSelect: $('pullSourceSelect'),
        confirmPullBtn: $('confirmPullBtn'),
        confirmTransferBtn: $('confirmTransferBtn'),
        storageSourceSelector: $('storageSourceSelector'),
        storageSourceSlotSelect: $('storageSourceSlotSelect'),

        // 從抽卡統計匯入 Modal
        gachaImportBtn: $('gachaImportBtn'),
        gachaImportModal: $('gachaImportModal'),
        gachaImportSource: $('gachaImportSource'),
        gachaAccountSelect: $('gachaAccountSelect'),
        gachaShowDate: $('gachaShowDate'),
        gachaChangeAccountBtn: $('gachaChangeAccountBtn'),
        gachaImportTarget: $('gachaImportTarget'),
        gachaImportList: $('gachaImportList'),
        confirmGachaImportBtn: $('confirmGachaImportBtn'),

        // 雲端狀態
        cloudStatus: $('cloudStatus'),
        cloudStatusText: $('cloudStatusText'),
        statusDot: document.querySelector('.status-dot')
    };

    // 轉移視窗的目標容器說明文字
    const transferTargetLabel = DOM.transferTargetContainer.querySelector('p');

    // Firebase 相關
    let db = null;
    let auth = null;
    let currentUser = null;
    let isCloudMode = false;
    let isCloudLoading = false;   // 讀取雲端資料期間不寫入雲端，避免舊資料覆蓋雲端
    let hasSaveDuringLoad = false;   // 載入期間做的修改 (資料會被載入的內容取代，載完要提醒使用者)
    let envAppId = 'default-app-id';

    // 儲存狀態：editRev 每次修改 +1，savedRev 是已確定存好 (或已處理掉) 的版次，editRev > savedRev 就是有未存的修改
    let editRev = 0;
    let savedRev = 0;
    let saveTimeout = null;          // 修改後的 debounce 計時
    let retryTimer = null;           // 儲存失敗後的自動重試計時
    let retryStep = 0;               // 自動重試的退避階段
    let savePromise = null;          // 進行中的儲存 (同時只會有一個 transaction)
    let slotEpoch = 0;               // 每次切換存檔 +1，切走又切回時，切走前送出的儲存不算目前這份
    let saveBlocked = false;         // 刪除存檔等流程期間，擋住自動存檔 (含重試、網路恢復)
    let slotAttempts = [];           // 目前存檔這份修改「送出過但不確定成功與否」的版本
    let draftOk = true;              // 最近一次草稿是否寫成功 (沒寫成功時，關頁前要攔)
    let authEpoch = 0;               // 每次登入狀態變化 +1，過期的非同步流程要停手
    let authSettled = false;         // 登入狀態是否已確認 (Firebase 回報過，或載入逾時)
    let dataOwnerUid = null;         // 畫面上雲端資料的所屬帳號 (快取還原時是快取使用者)
    let bootContext = null;          // 重新整理後、登入確認前顯示的內容：{ uid, slot, base, attempts }
    let slotOpBusy = false;          // 切換 / 新增 / 刪除存檔進行中，擋住重複操作
    let logoutIntent = null;         // 使用者按下登出鈕後、登出完成前：{ uid, discard }

    // 分頁存活判斷：每次載入頁面一個隨機 pageId，用 Web Locks 佔住；
    // 草稿屬於某個 pageId，那頁還活著 (鎖被佔住) 就不碰它的草稿，已關掉的分頁留下的草稿才由這頁接手
    const pageId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    const hasLocks = !!(navigator.locks && typeof navigator.locks.request === 'function');
    const claimedPages = new Set();
    const lockName = (id) => `ms.fruit.page.${id}`;
    const holdLock = (id) => {
        try {
            navigator.locks.request(lockName(id), () => new Promise(() => {})).catch(() => {});
        } catch (e) { /* 沒有鎖就當作都接得到 */ }
    };
    if (hasLocks) holdLock(pageId);

    function tryClaimOnce(id) {
        return new Promise((resolve) => {
            try {
                navigator.locks.request(lockName(id), { ifAvailable: true }, (lock) => {
                    if (!lock) { resolve(false); return undefined; }
                    resolve(true);
                    return new Promise(() => {});   // 接手後一直佔著
                }).catch(() => resolve(false));
            } catch (e) {
                resolve(false);
            }
        });
    }

    // 接手某頁的草稿：那頁已關閉 (拿得到鎖) 回傳 true；重整時舊頁可能還在收尾，隔 300ms 再試一次
    async function claimPage(id) {
        if (id === pageId || claimedPages.has(id) || !hasLocks) return true;
        let ok = await tryClaimOnce(id);
        if (!ok) {
            await new Promise((resolve) => setTimeout(resolve, 300));
            ok = await tryClaimOnce(id);
        }
        if (ok) claimedPages.add(id);
        return ok;
    }
    const adoptedDraftKeys = new Map();   // 內容已套用到畫面、但還沒能改寫成自己草稿的舊草稿：key -> { uid, slot }
    const isMyDraft = (draft) => draft.pageId === pageId || claimedPages.has(draft.pageId);

    // 存檔槽位
    //   登入時 slotList 為雲端清單 (所有裝置共用)，未登入時為這台電腦的本機清單；
    //   兩份清單分開保存，登出後會換回本機清單，雲端清單不會留在這台電腦上。
    let currentSlot = 'default';
    let slotList = readLocalSlotList();
    let slotSource = 'local';             // 'local' | 'cloud'：目前 slotList 的來源
    let cloudSlotNames = {};              // 雲端清單中的存檔名稱
    let cloudSlotListSynced = false;      // 已和雲端清單同步完成，之後的變更才寫回雲端

    // 所有存檔資料 (欄位見 DATA_FIELDS)
    let state = createDefaultState();
    let ownedUnits = new Map();
    let ownedNumbers = new Map();
    let ownedContext = null;
    let ownedBusy = false;
    let migrationBusy = false;
    let upgradeRevision = 0;
    let ownedStorageError = '';
    let localSlotChanged = false;
    let characterRoster = null;
    const characterSuffix = (unit) => (ownedNumbers.get(unit.id) || '') + ownedSlot.unitLabel(unit).slice(unit.name.length)
        + (unit.state === 'trashed' ? '（垃圾桶）' : '');
    const characterLabel = (id, display = (name) => name) => {
        if (!ownedSlot.isOwned(state)) return display(id);
        const unit = ownedUnits.get(id);
        return unit ? display(unit.name) + characterSuffix(unit) : '找不到角色（' + id + '）';
    };
    const characterText = (id) => characterLabel(id, nameText);
    function matchesCharacter(id, query) {
        if (ownedSlot.matchesUnitName(characterLabel(id), query)) return true;
        const name = ownedSlot.isOwned(state) ? ownedUnits.get(id)?.name : id;
        return !!name && ownedSlot.matchesUnitName(name, query, nameDisplay?.characterNames);
    }

    // 轉移狀態
    let currentTransfer = { sourceType: '', sourceIndex: -1, fruitName: '' };
    let storageSourceSlots = {};
    const transferTargetSlots = new Map();   // 目標容器 -> 自動放入的欄位 index

    // 搬入狀態 (從分配表直接把庫存果實搬給主力角色)
    let currentPull = { charName: '', slotIndex: -1, fruitName: '', sources: [] };


    // =====================================================
    // 4. 存檔：LocalStorage / 雲端 / 存檔槽位
    // =====================================================
    const localKeyFor = (slot, key) => (slot === 'default' ? key : `${slot}_${key}`);
    const getLocalKey = (key) => localKeyFor(currentSlot, key);
    const getSaveDocName = (slot = currentSlot) => (slot === 'default' ? 'fruit_assign' : `fruit_assign_${slot}`);

    // Firestore 路徑：優先用工具箱共用的 MSShared.PATHS；shared.js 沒載入時退回原字串（結果相同）
    const sharedPaths = () => (window.MSShared && window.MSShared.PATHS) || null;
    const fruitSavePath = (uid, slot) => (sharedPaths()
        ? sharedPaths().fruitSave(envAppId, uid, slot)
        : ['artifacts', envAppId, 'users', uid, 'fruit_data', getSaveDocName(slot)]);
    const fruitSlotListPath = (uid) => (sharedPaths()
        ? sharedPaths().fruitSlotList(envAppId, uid)
        : ['artifacts', envAppId, 'users', uid, 'fruit_data', SLOT_LIST_DOC]);
    const gachaRecordsPath = (uid) => (sharedPaths()
        ? sharedPaths().gachaRecords(envAppId, uid)
        : ['artifacts', envAppId, 'users', uid, ...GACHA_CLOUD_DOC]);
    const sharedCharactersPath = () => (sharedPaths() ? sharedPaths().sharedCharacters : CHARACTER_FIXES_DOC);

    // 存檔名稱：依目前清單來源讀寫 (雲端清單的名稱有變動時會寫回雲端)
    const getSlotNameCache = () => (slotSource === 'cloud' ? { ...cloudSlotNames } : readJson(LOCAL_SLOT_NAMES_KEY, {}));
    function setSlotNameCache(cache) {
        if (slotSource !== 'cloud') {
            store.set(LOCAL_SLOT_NAMES_KEY, JSON.stringify(cache));
            return;
        }
        if (JSON.stringify(cache) === JSON.stringify(cloudSlotNames)) return;
        cloudSlotNames = { ...cache };
        persistSlotList();
    }

    const getSelectedSlotText = (fallback = '') =>
        DOM.saveSlotSelect.options[DOM.saveSlotSelect.selectedIndex]?.text || fallback;

    const pickData = ({ backup = false } = {}) => {
        const data = ownedSlot.pack(pickFields({ ...state.legacy, ...state }));
        return backup ? backupSlotData(data, { local: !bootContext && (!cloudActive() || !currentBase().exists) }) : data;
    };
    const activeFields = (data) => Object.fromEntries(Object.entries(data).filter(([field]) => !ownedSlot.legacyFields.includes(field)));
    async function setSlotDocument(tx, ref, data, existing, uid, id) {
        if (ownedSlot.isOwned(data) && !existing) {
            const { slots } = await cloudBindings(tx, uid);
            checkBinding(slots, id, data.ownedAccountId);
            ownedSlot.resolveBinding(data, await readCloudOwnedRoster(tx, uid, data.ownedAccountId));
        }
        if (!ownedSlot.isOwned(data) || !existing) {
            tx.set(ref, data);
            return;
        }
        const payload = activeFields(data);
        // 整個果實欄位替換，清除角色後才不會留下舊的鍵。
        tx.set(ref, payload, { mergeFields: Object.keys(payload) });
    }

    // 鳥籠固定 BANK_SLOTS 格：不足補空，多的截掉
    const normalizeBank = (bank) =>
        Array.from({ length: BANK_SLOTS }, (_, i) => (Array.isArray(bank) && bank[i]) || '');

    // 將讀到的資料套用到 state (缺少的欄位使用預設值)
    // 換成另一份資料 (載入存檔、雲端更新) 時會清空復原紀錄；復原 / 重做本身用 keepHistory 保留紀錄
    function normalizeData(data) {
        if (ownedSlot.isOwned(data)) {
            const fields = pickFields(ownedSlot.validate(data));
            delete fields.ownedMigrationDeferred;
            return { ...fields, bankAssignments: normalizeBank(data.bankAssignments),
                fruitCategories: asObject(data.fruitCategories, cloneDefaultFruits()),
                recordName: typeof data.recordName === 'string' ? data.recordName : '' };
        }
        const defaults = createDefaultState();
        const out = {};
        DATA_FIELDS.forEach((field) => { out[field] = data[field] || defaults[field]; });
        out.bankAssignments = normalizeBank(out.bankAssignments);
        out.gachaImports = sanitizeGachaImports(out.gachaImports);
        if (typeof out.gachaAccount !== 'string') out.gachaAccount = '';
        if (data.ownedMigrationDeferred === true && window.MSOwnedMigrate.needsMigration(out)) out.ownedMigrationDeferred = true;
        return out;
    }

    function applyData(data, { keepHistory = false } = {}) {
        const normalized = normalizeData(data);
        state = ownedSlot.view(normalized);
        ownedStorageError = '';
        if (!keepHistory) resetHistory();
    }

    // 比對草稿與雲端內容時，雙方都先套用和 applyData 相同的預設值補齊
    const compareOptions = { fields: SLOT_FIELDS, normalize: normalizeData };
    const sameData = (a, b) => sameContent(a, b, SLOT_FIELDS, normalizeData);

    function updateCloudStatus(status, msg) {
        DOM.cloudStatus.style.display = 'flex';
        DOM.cloudStatusText.textContent = msg;
        DOM.statusDot.className = 'status-dot';

        if (status === 'online') DOM.statusDot.classList.add('status-online');
        else if (status === 'saving') DOM.statusDot.classList.add('status-saving');
        else DOM.statusDot.classList.add('status-offline');
    }

    // ---- LocalStorage ----
    // 讀取某個存檔在這台電腦上的資料 (不影響目前畫面)
    function readLocalSlotData(slot, { raw = false } = {}) {
        const data = createDefaultState();
        const get = (field) => raw ? localStorage.getItem('ms.fruit.' + localKeyFor(slot, field)) : store.get(localKeyFor(slot, field));
        const owned = get(OWNED_SLOT_KEY);
        const separate = owned === null ? {} : JSON.parse(owned);
        if (owned !== null && !ownedSlot.isOwned(separate) && separate?.ownedMigrationDeferred !== true) {
            throw new Error('本機持有存檔格式無效');
        }
        DATA_FIELDS.forEach((field) => {
            const item = get(field);
            if (item === null && ownedSlot.isOwned(separate) && ownedSlot.legacyFields.includes(field)) delete data[field];
            if (field === 'recordName') data.recordName = item || '';
            else if (item) data[field] = JSON.parse(item);
        });
        const combined = { ...data, ...separate };
        return raw ? combined : normalizeData(combined);
    }

    function loadFromLocalStorage() {
        localSlotChanged = false;
        try {
            state = ownedSlot.view(readLocalSlotData(currentSlot));
            ownedStorageError = '';
            resetHistory();
            console.log(`[DATA] LocalStorage 載入成功 (Slot: ${currentSlot})`);
        } catch (e) {
            clearMemoryData();
            ownedStorageError = '無法讀取本機存檔，已暫停編輯。';
            console.error('LocalStorage 讀取失敗', e);
        }
    }

    // 從本工具的儲存鍵找出有角色資料的存檔 ID，預設存檔另行處理。
    const hasLocalSlot = (id) => store.get(localKeyFor(id, 'characters')) !== null
        || store.get(localKeyFor(id, OWNED_SLOT_KEY)) !== null;
    function getLocalSlotIdsWithData() {
        const suffix = new RegExp('_(?:characters|' + OWNED_SLOT_KEY + ')$');
        return [...new Set(store.keys().filter((key) => suffix.test(key)).map((key) => key.replace(suffix, '')))]
            .filter((slot) => slot && slot !== 'default');
    }

    function writeLocalOwnedSlot(slot, data, { copyLegacy = false } = {}) {
        const key = localKeyFor(slot, OWNED_SLOT_KEY);
        const previous = JSON.parse(store.get(key) ?? '{}');
        const next = copyLegacy ? data : { ...previous, ...activeFields(data) };
        if (ownedSlot.isOwned(data)) delete next.ownedMigrationDeferred;
        if (!store.set(key, JSON.stringify(next))) throw new Error('無法儲存到這台裝置');
    }

    function saveToLocalStorage() {
        if (localSlotChanged) throw new Error('其他分頁已更新存檔，請先下載這份修改的備份。');
        if (!ownedSlot.isOwned(state)) {
            const key = getLocalKey(OWNED_SLOT_KEY);
            const stored = JSON.parse(store.get(key) ?? '{}');
            if (ownedSlot.isOwned(stored) || (stored.ownedMigrationDeferred && readLocalSlotData(currentSlot).ownedMigrationDeferred)) {
                throw new Error('存檔已在其他分頁升級，請先下載這份修改的備份。');
            }
            // 舊版可能把空白存檔標為保留。再次編輯時清掉遺留的標記。
            if (stored.ownedMigrationDeferred) {
                store.remove(key);
                if (store.get(key) !== null) throw new Error('無法清除空白存檔的舊版標記。');
            }
        }
        if (ownedSlot.isOwned(state)) writeLocalOwnedSlot(currentSlot, pickData());
        else DATA_FIELDS.forEach((field) => {
            const value = field === 'recordName' ? state.recordName : JSON.stringify(state[field]);
            if (!store.set(getLocalKey(field), value)) throw new Error('無法儲存到這台裝置');
        });
        store.set(LAST_SELECTED_SLOT_KEY, currentSlot);
    }

    function clearLocalSlotData(slot) {
        [...DATA_FIELDS, LEGACY_INVENTORY_KEY, OWNED_SLOT_KEY].forEach((field) => store.remove(localKeyFor(slot, field)));
    }

    // ---- 雲端 ----
    const getCloudDocRef = (uid, slot = currentSlot) => {
        const { doc } = window.firebaseModules;
        return doc(db, ...fruitSavePath(uid, slot));
    };

    const getSlotListDocRef = (uid) => {
        const { doc } = window.firebaseModules;
        return doc(db, ...fruitSlotListPath(uid));
    };

    // 雲端資料快取 (每個存檔槽位分開存，避免重新整理後套用到別的存檔)
    const getDataCacheKey = (uid, slot = currentSlot) => `${DATA_CACHE_PREFIX}${uid}_${slot}`;
    const cacheCloudData = (uid, data, slot = currentSlot) => safeSessionSet(getDataCacheKey(uid, slot), JSON.stringify(data));

    // ---- 雲端版本檢查 (兩台裝置同時開著時，避免互相覆蓋) ----
    //   每次寫入時 version + 1。寫入前在 transaction 裡比對雲端的 version 與 lastUpdated
    //   是否和上次讀到 / 寫入的一樣，只要有一個不同就當作其他裝置改過。
    //   (舊版網頁寫入時不會更新 version，所以 lastUpdated 也要比；大家都換成新版後可拿掉)
    //   版本比對的純函式 (versionOf / isSameVersion) 在 drafts.js，草稿也用同一套判斷。
    const CONFLICT_PREFIX = '雲端資料已被其他裝置更新，';
    const snapVersion = (snap) => versionOf(snap.exists() ? snap.data() : null);
    const nextVersion = (snap) => (snap.exists() && Number.isInteger(snap.data().version) ? snap.data().version : 0) + 1;

    // 目前存檔在雲端「上次讀到 / 寫入」的版本 (data 為 null 代表雲端沒有這份文件)
    let slotDocBase = { slot: null, exists: false };
    const rememberSlotDoc = (slot, data) => { slotDocBase = { slot, ...versionOf(data) }; };

    // 目前存檔的版本基底 (存進草稿用，不含 slot)
    function currentBase() {
        if (slotDocBase.slot !== currentSlot) return { exists: false };
        const { slot, ...base } = slotDocBase;
        return base;
    }

    const cloudActive = () => !!(isCloudMode && currentUser && db);
    const hasUnsaved = () => editRev > savedRev;
    const saveEpoch = () => `${authEpoch}.${slotEpoch}`;
    const isCurrentContext = (uid, slot, epoch) => !!currentUser && currentUser.uid === uid && currentSlot === slot && saveEpoch() === epoch;
    const ownerUid = () => (bootContext ? bootContext.uid : (currentUser ? currentUser.uid : null));

    // ---- 草稿 (登入後沒存成功的修改，先留一份在這台裝置) ----
    const UNSAVED_MSG = '儲存失敗，修改已保留在這台裝置，連線後自動補存';
    const NO_DRAFT_MSG = '儲存失敗，且這台裝置也無法保留修改，請先「下載備份」保存資料';
    const SAVE_DEBOUNCE_MS = 1000;
    const SAVE_WAIT_MS = 15000;      // 切換 / 登出 / 刪除前等儲存回應的上限
    const RETRY_DELAYS = [5000, 15000, 30000, 60000];   // 儲存失敗後自動重試的間隔，最後一個重複使用

    // 把目前存檔的內容寫成草稿。登入確認前 (bootContext) 用快取 / 草稿帶來的版本資訊，登入後用目前的雲端基底
    function writeCurrentDraft() {
        const owner = bootContext || (currentUser
            ? { uid: currentUser.uid, slot: currentSlot, base: currentBase(), attempts: slotAttempts }
            : null);
        if (!owner) return true;
        draftOk = draftStore.write({
            uid: owner.uid, slot: owner.slot, pageId, rev: editRev, base: owner.base, attempts: owner.attempts, data: pickData()
        });
        return draftOk;
    }

    // 刪掉這頁在某帳號某存檔的草稿，以及內容已套用到畫面的舊草稿
    // (只是接手、還沒套用的草稿不能刪：內容可能沒上傳過，留到下次登入處理)
    function removeMyDrafts(uid, slot) {
        draftStore.removeSlot(uid, slot, [pageId]);
        for (const [key, owner] of adoptedDraftKeys) {
            if (owner.uid !== uid || owner.slot !== slot) continue;
            draftStore.remove(key);
            adoptedDraftKeys.delete(key);
        }
    }

    // 畫面上的修改即將被換掉、又沒有草稿可以保底：下載備份，避免無聲遺失
    function rescueUnsaved() {
        if (!hasUnsaved() || draftOk) return false;
        downloadJson(pickData(), `${state.recordName || '果實分配'}_未上傳備份_${dateStamp(true)}.json`);
        customAlert('這台裝置無法保留還沒上傳的修改，已改為下載備份檔。');
        return true;
    }

    // 放棄目前存檔未存的修改 (已另外下載備份，或存檔本身要刪除 / 初始化)
    function discardUnsaved() {
        cancelPendingSave();
        savedRev = editRev;
        slotAttempts = [];
        draftOk = true;
        const uid = ownerUid();
        if (uid) removeMyDrafts(uid, currentSlot);
    }

    // 送出前記下這次的版本：回應遺失 (關頁、斷線) 時雲端其實可能已寫入，之後靠它認出是自己寫的
    function recordAttempt(uid, slot, epoch, attempts) {
        if (isCurrentContext(uid, slot, epoch)) {
            slotAttempts = attempts;
            writeCurrentDraft();
            return;
        }
        const mine = draftStore.list(uid).find((d) => d.pageId === pageId && d.slot === slot);
        if (mine) draftStore.write({ ...mine, attempts });
    }

    // 寫入雲端前先比對版本；雲端被其他裝置改過時不寫入，回傳 conflict
    // (完整覆寫雲端文件，不使用 merge，避免已刪除 / 改名的舊資料殘留在雲端)
    // 只負責寫入與回報，成功後的記錄 (版本基底、快取、草稿) 由呼叫端依當下狀態處理
    async function writeToCloud({ recordAttempts = true } = {}) {
        const { runTransaction } = window.firebaseModules;
        const uid = currentUser.uid;
        const slot = currentSlot;
        const epoch = saveEpoch();
        const ref = getCloudDocRef(uid, slot);
        const base = currentBase();
        const mine = pickData();
        const knownAttempts = slotAttempts;   // 以送出前已記下的版本判斷；transaction 重跑時不能把上一輪自己的嘗試算進去

        const result = await runTransaction(db, async (tx) => {
            const snap = await tx.get(ref);
            const cloudData = snap.exists() ? snap.data() : null;
            if (!isKnownVersion(snapVersion(snap), base, knownAttempts)) {
                // 版本不符但內容一樣：上一次送出其實已成功 (回應遺失)，不算衝突
                if (cloudData && sameData(cloudData, mine)) return { conflict: false, saved: cloudData };
                return { conflict: true, cloudData };
            }
            const dataToSave = { ...mine, version: nextVersion(snap), lastUpdated: new Date() };
            if (recordAttempts) {
                recordAttempt(uid, slot, epoch, appendAttempt(knownAttempts, { version: dataToSave.version, stamp: dataToSave.lastUpdated.getTime() }));
            }
            await setSlotDocument(tx, ref, dataToSave, snap.exists(), uid, slot);
            return { conflict: false, saved: dataToSave };
        });

        if (result.conflict) return { conflict: true, slot, cloudData: result.cloudData, mine };
        return { conflict: false, uid, slot, epoch, saved: result.saved };
    }

    // 寫入成功後記住新的版本與快取；寫完時已換帳號 / 換存檔就什麼都不動
    function commitWriteResult({ uid, slot, epoch, saved }) {
        if (!isCurrentContext(uid, slot, epoch)) return;
        rememberSlotDoc(slot, saved);
        slotAttempts = [];
        cacheCloudData(uid, saved, slot);
    }

    function jsonDownloadLink(data, fileName) {
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = fileName;
        a.textContent = fileName;
        return a;
    }

    function downloadJson(data, fileName) {
        const a = jsonDownloadLink(backupSlotData(data), fileName);
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }

    const dateStamp = (withTime = false) => {
        const now = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
        return withTime ? `${date}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}` : date;
    };

    // 存檔衝突：先把這台剛才的版本下載成備份，再重新載入雲端的最新資料
    function handleSaveConflict({ slot, cloudData, mine }, { backup = true, message } = {}) {
        cancelPendingSave();
        retryStep = 0;
        const isCurrent = slot === currentSlot;
        if (backup) {
            const myData = isCurrent ? pickData() : mine;   // 包含存檔送出後才做的修改
            downloadJson(myData, `${myData.recordName || '果實分配'}_衝突備份_${dateStamp(true)}.json`);
        }

        if (isCurrent) {
            rememberSlotDoc(slot, cloudData);
            // 這份修改已備份、由雲端最新資料取代：清掉未存標記與本機草稿
            savedRev = editRev;
            slotAttempts = [];
            draftOk = true;
            removeMyDrafts(currentUser.uid, slot);
        }
        if (cloudData) cacheCloudData(currentUser.uid, cloudData, slot);
        else sessionStorage.removeItem(getDataCacheKey(currentUser.uid, slot));

        if (isCurrent) {
            if (cloudData) applyData(cloudData);
            else clearMemoryData();   // 這個存檔已在其他裝置刪除或初始化
            renderAll();
        }
        updateCloudStatus('online', `已載入其他裝置的最新資料 (${getSelectedSlotText()})`);
        customAlert(message || (backup
            ? `${CONFLICT_PREFIX}已重新載入最新資料，你剛才的修改已下載備份，請重新操作。`
            : `${CONFLICT_PREFIX}已重新載入最新資料。`), '雲端資料已更新');
    }

    // ---- 儲存狀態機 ----
    //   saveData()：每次修改呼叫。雲端模式下先同步寫草稿，再排 debounce 存檔。
    //   performSave()：單飛，把目前的修改送到雲端；失敗時保持「有未存」並自動重試 (5s→15s→30s→60s)。
    //   ensureSaved()：切換存檔 / 登出前確認修改已存好，失敗時讓使用者選擇。
    function saveData() {
        if (bootContext && bootContext.slot === currentSlot) {
            // 重新整理後、登入狀態還沒確認：不能存本機 (本機存檔放的是離線資料，不是這份雲端資料)，只寫草稿
            editRev++;
            writeCurrentDraft();
            updateCloudStatus('offline', draftOk ? '尚未確認登入，修改已保留在這台裝置，確認後自動上傳' : NO_DRAFT_MSG);
            return;
        }
        if (!authSettled || isCloudLoading) {
            // 畫面上是空的 / 即將被載入的資料取代，這時存起來會蓋掉真正的資料：不存，載完提醒使用者
            hasSaveDuringLoad = true;
            return;
        }
        if (cloudActive()) {
            editRev++;
            writeCurrentDraft();
            if (!draftOk) updateCloudStatus('offline', NO_DRAFT_MSG);
            if (!saveBlocked) scheduleSave();
            return;
        }
        editRev++;
        saveLocalChanges();
    }

    function saveLocalChanges() {
        try {
            saveToLocalStorage();
            savedRev = editRev;
            draftOk = true;
        } catch (error) {
            draftOk = false;
            updateCloudStatus('offline', '本機儲存失敗，請下載備份');
            console.error('[DATA]', error);
            return;
        }
        if (!isCloudMode) updateCloudStatus('offline', `離線模式: ${currentSlot}`);
    }

    function scheduleSave(delay = SAVE_DEBOUNCE_MS) {
        clearTimeout(saveTimeout);
        saveTimeout = setTimeout(() => { performSave(); }, delay);
    }

    function scheduleRetry() {
        clearTimeout(retryTimer);
        const delay = RETRY_DELAYS[Math.min(retryStep, RETRY_DELAYS.length - 1)];
        retryStep++;
        retryTimer = setTimeout(() => { performSave(); }, delay);
    }

    function cancelPendingSave() {
        clearTimeout(saveTimeout);
        clearTimeout(retryTimer);
    }

    // 換帳號 / 換存檔：放掉前一份還沒回應的儲存，不讓它卡住新的
    function detachSave() {
        cancelPendingSave();
        savePromise = null;
        retryStep = 0;
    }

    // 等儲存完成，網路沒回應時最多等 SAVE_WAIT_MS；回傳是否等到
    const waitForSave = (promise) => Promise.race([
        promise.then(() => true),
        new Promise((resolve) => setTimeout(() => resolve(false), SAVE_WAIT_MS))
    ]);

    // 單飛：同時只有一個 transaction；進行中又被呼叫就等同一個結果 (新修改在完成後會再排一次)
    function performSave() {
        if (savePromise) return savePromise;
        const promise = doSave().catch((e) => {
            console.error('[CLOUD] 儲存流程錯誤', e);
            return 'failed';
        }).finally(() => {
            if (savePromise === promise) savePromise = null;   // 等待期間換帳號 / 換存檔時，現在的儲存另有一個
        });
        savePromise = promise;
        return promise;
    }

    // 回傳 'saved' | 'conflict' | 'failed' | 'stale' | 'idle'
    async function doSave() {
        cancelPendingSave();
        if (!cloudActive() || saveBlocked || isCloudLoading || bootContext) return 'idle';
        if (!hasUnsaved()) return 'saved';

        const rev = editRev;
        const { uid } = currentUser;
        const slot = currentSlot;
        const epoch = saveEpoch();
        updateCloudStatus('saving', `儲存中 (${getSelectedSlotText(slot)})...`);

        let result;
        try {
            result = await writeToCloud();
        } catch (e) {
            console.error('[CLOUD] 雲端儲存失敗', e);
            if (!isCurrentContext(uid, slot, epoch)) return 'stale';   // 已登出 / 換帳號 / 換存檔：草稿留著，不重試
            updateCloudStatus('offline', draftOk ? UNSAVED_MSG : NO_DRAFT_MSG);
            scheduleRetry();
            return 'failed';
        }

        if (!isCurrentContext(uid, slot, epoch)) {
            // 存檔完成時情境已變：成功就只刪「這次存的那一版」草稿，不碰畫面、快取與版本基底
            if (!result.conflict) {
                const draft = draftStore.list(uid).find((d) => d.pageId === pageId && d.slot === slot);
                if (draft && draft.rev === rev) draftStore.remove(draft.key);
            }
            return 'stale';
        }
        if (result.conflict) {
            handleSaveConflict(result);
            return 'conflict';
        }

        commitWriteResult(result);
        retryStep = 0;
        savedRev = Math.max(savedRev, rev);
        if (editRev === rev) {
            removeMyDrafts(uid, slot);
            draftOk = true;
            updateCloudStatus('online', `已同步至雲端 (${getSelectedSlotText()})`);
        } else {
            writeCurrentDraft();   // 存的過程中又有修改：用新的版本基底重寫草稿，完成後再排一次
            scheduleSave();
        }
        return 'saved';
    }

    // 切換存檔 / 新增存檔 / 登出前：確認目前的修改已存好。
    // 回傳 'saved' (已存好或沒有未存) | 'cancelled' (使用者取消) | 'discard' (已下載備份，放棄未上傳的修改)
    async function ensureSaved(actionLabel) {
        for (;;) {
            const local = !cloudActive() && !bootContext;
            if (local && hasUnsaved()) saveLocalChanges();
            for (let i = 0; i < 3; i++) {
                if (savePromise && !(await waitForSave(savePromise))) break;
                if (!hasUnsaved()) return 'saved';   // 沒有未存；等待期間資料換了 (衝突處理、登出) 也當作已處理
                if (!cloudActive()) break;
                if (!(await waitForSave(performSave()))) break;
            }
            if (!hasUnsaved()) return 'saved';

            const choice = await customChoice(
                (local ? '儲存失敗：目前的修改還沒有儲存在這台裝置。'
                    : `儲存失敗：目前的修改還沒有上傳到雲端${draftOk ? '（已暫存在這台裝置）' : '（這台裝置也無法暫存，請務必先下載備份）'}。`)
                    + `要先處理才能${actionLabel}。`,
                '⚠️ 修改尚未儲存',
                [
                    { value: 'retry', label: '再試一次', cls: 'btn-blue' },
                    { value: 'discard', label: `下載備份並放棄未儲存的修改，繼續${actionLabel}`, cls: 'btn-red' }
                ]
            );
            if (choice !== null && !hasUnsaved()) return 'saved';   // 視窗開著時已自動補存
            if (choice === 'retry') continue;
            if (choice === 'discard') {
                downloadJson(pickData(), `${state.recordName || '果實分配'}_未上傳備份_${dateStamp(true)}.json`);
                return 'discard';
            }
            return 'cancelled';
        }
    }

    // 登入狀態還沒確認 / 載入中：不能動存檔 (切換、新增、刪除、載入備份)
    function blockedByAuth() {
        if (authSettled && !isCloudLoading) return false;
        customAlert('正在確認登入狀態，請稍候。');
        return true;
    }

    function bindLifecycleEvents() {
        // 網路恢復：立刻補存
        window.addEventListener('online', () => {
            if (cloudActive() && hasUnsaved() && !saveBlocked && !isCloudLoading) {
                retryStep = 0;
                performSave();
            }
        });
        // 分頁切到背景 / 關閉：有未存的修改就立刻送一次 (盡力而為，不依賴它；保底是草稿)
        const flushOnLeave = () => {
            if (cloudActive() && hasUnsaved() && !saveBlocked && !isCloudLoading && !bootContext) performSave();
        };
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushOnLeave(); });
        window.addEventListener('pagehide', flushOnLeave);
        // 有未存的修改、而且連草稿都沒寫成功：關頁前攔一下，避免無聲遺失
        window.addEventListener('beforeunload', (e) => {
            if (hasUnsaved() && !draftOk) {
                e.preventDefault();
                e.returnValue = '';
            }
        });
    }

    // 資料有變動時一律呼叫：存檔 + 重新渲染 + 記錄復原步驟
    // (history: false 用於程式自動補資料，不算一個復原步驟)
    // 復原紀錄在重新渲染後才記錄，因為渲染時可能會補上一些空欄位
    function commit({ history = true } = {}) {
        saveData();
        renderAll();
        if (history) recordHistory();
        else historyBase = snapshotState();
    }

    function clearMemoryData() {
        state = createDefaultState();
        ownedStorageError = '';
        resetHistory();
    }

    // ---- 復原 / 重做 ----
    // 每次 commit 前後比對整份資料，有變動就把變動前的樣子存進復原紀錄。
    // 紀錄只存在這個分頁：重新整理、切換存檔、載入雲端最新資料時清空。
    const HISTORY_LIMIT = 20;
    let undoStack = [];
    let redoStack = [];
    let historyBase = null;   // 上一次 commit 後的資料 (JSON 字串)
    let historyBasePending = true;   // 換了資料後，等下一次渲染完再記錄起點
    const snapshotState = () => JSON.stringify(pickData());

    function updateHistoryButtons() {
        if (!DOM.undoBtn) return;
        DOM.undoBtn.disabled = undoStack.length === 0 || editDisabled();
        DOM.redoBtn.disabled = redoStack.length === 0 || editDisabled();
        DOM.undoBtn.title = undoStack.length ? `復原上一步（還可復原 ${undoStack.length} 步，Ctrl+Z）` : '沒有可以復原的操作';
        DOM.redoBtn.title = redoStack.length ? `重做（還可重做 ${redoStack.length} 步，Ctrl+Y）` : '沒有可以重做的操作';
    }

    function resetHistory() {
        undoStack = [];
        redoStack = [];
        historyBasePending = true;
        updateHistoryButtons();
    }

    // renderAll 最後呼叫：換了資料後，以渲染完的樣子當作復原的起點
    function settleHistoryBase() {
        if (!historyBasePending) return;
        historyBase = snapshotState();
        historyBasePending = false;
    }

    function recordHistory() {
        settleHistoryBase();
        const now = snapshotState();
        if (historyBase !== null && now !== historyBase) {
            undoStack.push(historyBase);
            if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
            redoStack = [];
        }
        historyBase = now;
        updateHistoryButtons();
    }

    // 復原：from = undoStack, to = redoStack；重做相反
    function stepHistory(from, to) {
        if (from.length === 0 || isCloudLoading || editDisabled()) return;
        recordHistory();   // 先收進還沒 commit 的變動 (例如剛改的存檔名稱)
        if (from.length === 0) return;
        to.push(snapshotState());
        applyData(JSON.parse(from.pop()), { keepHistory: true });
        saveData();
        renderAll();
        historyBase = snapshotState();
        updateHistoryButtons();
    }
    const undo = () => stepHistory(undoStack, redoStack);
    const redo = () => stepHistory(redoStack, undoStack);

    // ---- 存檔槽位 ----
    function renderSlotOptions() {
        const cache = getSlotNameCache();
        DOM.saveSlotSelect.innerHTML = '';

        slotList.forEach((slotId, index) => {
            const savedName = cache[slotId];
            const fallbackName = slotId === 'default' ? '存檔 1 (預設)' : `存檔 ${index + 1}`;
            addOption(DOM.saveSlotSelect, slotId, `📁 ${savedName || fallbackName}`);
        });
        DOM.saveSlotSelect.value = currentSlot;
    }

    // ---- 存檔清單 (本機 / 雲端) ----
    function useLocalSlotList() {
        slotSource = 'local';
        slotList = readLocalSlotList();
        cloudSlotNames = {};
        cloudSlotListSynced = false;
    }

    function useCloudSlotList(ids, names) {
        slotSource = 'cloud';
        slotList = ids.includes('default') ? [...ids] : ['default', ...ids];
        cloudSlotNames = { ...names };
        cacheCloudSlotList();
    }

    function cacheCloudSlotList() {
        if (!currentUser) return;
        safeSessionSet(SLOT_LIST_CACHE_PREFIX + currentUser.uid, JSON.stringify({ ids: slotList, names: cloudSlotNames }));
    }

    // 重新整理時先用快取的雲端清單，不必等 Firebase
    function restoreCachedCloudSlotList(uid) {
        const cached = (() => {
            try { return JSON.parse(sessionStorage.getItem(SLOT_LIST_CACHE_PREFIX + uid)); } catch (e) { return null; }
        })();
        if (!cached || !Array.isArray(cached.ids)) return;
        slotSource = 'cloud';
        slotList = cached.ids;
        cloudSlotNames = asObject(cached.names, {});
    }

    // 切換到上次使用的存檔 (不在目前清單中時改用預設存檔)
    function restoreLastSlot() {
        const lastSlot = store.get(LAST_SELECTED_SLOT_KEY);
        currentSlot = (lastSlot && slotList.includes(lastSlot)) ? lastSlot : 'default';
    }

    // 雲端存檔清單「上次讀到 / 寫入」的內容與版本，用來判斷其他裝置改了什麼
    let slotListBase = { exists: false, ids: [], names: {} };

    function parseSlotListDoc(data) {
        const slots = data && Array.isArray(data.slots) ? data.slots.filter((s) => s && typeof s.id === 'string') : [];
        const names = {};
        slots.forEach((s) => { if (s.name) names[s.id] = s.name; });
        return { ...versionOf(data), ids: slots.map((s) => s.id), names };
    }

    // 三方合併：以雲端最新清單為底，套上這台相對於 base 做的新增、刪除、改名
    // (兩邊各自新增 / 刪除的存檔都會保留；同一個存檔兩邊都改名時，以正在存檔的這台為準)
    function mergeSlotLists(base, mine, cloud) {
        const removedHere = new Set(base.ids.filter((id) => !mine.ids.includes(id)));
        const ids = cloud.ids.filter((id) => !removedHere.has(id));
        mine.ids.forEach((id) => { if (!base.ids.includes(id) && !ids.includes(id)) ids.push(id); });
        // 正在使用的存檔被其他裝置刪除時先保留在清單中，避免選單上找不到目前的存檔
        if (mine.ids.includes(currentSlot) && !ids.includes(currentSlot)) ids.push(currentSlot);
        if (!ids.includes('default')) ids.unshift('default');

        const names = {};
        ids.forEach((id) => {
            const renamedHere = mine.ids.includes(id) && (mine.names[id] || '') !== (base.names[id] || '');
            const name = renamedHere || !cloud.ids.includes(id) ? mine.names[id] : cloud.names[id];
            if (name) names[id] = name;
        });
        return { ids, names };
    }

    const sameSlotList = (a, b) => JSON.stringify(a.ids) === JSON.stringify(b.ids) && JSON.stringify(a.names) === JSON.stringify(b.names);

    async function writeSlotListToCloud() {
        const { runTransaction } = window.firebaseModules;
        const ref = getSlotListDocRef(currentUser.uid);
        const base = slotListBase;
        const mine = { ids: [...slotList], names: { ...cloudSlotNames } };
        cacheCloudSlotList();

        const result = await runTransaction(db, async (tx) => {
            const snap = await tx.get(ref);
            const cloud = parseSlotListDoc(snap.exists() ? snap.data() : null);
            // 雲端沒被其他裝置改過 (或清單已不存在) 就直接寫入這台的清單，否則合併
            const merged = !cloud.exists || isSameVersion(cloud, base) ? mine : mergeSlotLists(base, mine, cloud);
            const version = nextVersion(snap);
            const lastUpdated = new Date();
            tx.set(ref, { slots: merged.ids.map((id) => ({ id, name: merged.names[id] || '' })), version, lastUpdated });
            return { merged, version, stamp: lastUpdated.getTime() };
        });

        const { merged } = result;
        slotListBase = { exists: true, version: result.version, stamp: result.stamp, ...merged };
        if (sameSlotList(merged, mine)) return;

        // 合併進了其他裝置的修改：更新畫面上的清單
        slotList = [...merged.ids];
        cloudSlotNames = { ...merged.names };
        cacheCloudSlotList();
        renderSlotOptions();
        customAlert(`${CONFLICT_PREFIX}已自動合併兩邊的存檔清單修改。`, '雲端資料已更新');
    }

    // 存檔清單有變動時呼叫：雲端清單寫回雲端，本機清單寫入 localStorage
    async function persistSlotList() {
        if (slotSource !== 'cloud') {
            return store.set(LOCAL_SLOT_LIST_KEY, JSON.stringify(slotList));
        }
        cacheCloudSlotList();
        if (!(isCloudMode && currentUser && db && cloudSlotListSynced)) return true;
        try {
            await writeSlotListToCloud();
            return true;
        } catch (e) {
            console.error('[CLOUD] 存檔清單同步失敗', e);
            updateCloudStatus('offline', '存檔清單同步失敗');
            return false;
        }
    }

    // 登入時同步存檔清單：雲端還沒有清單就上傳本機清單，已有清單則以雲端為準
    // epoch 過期 (期間登入狀態又變了) 就停手並回傳 false，不能把甲的清單或資料寫到乙
    async function syncSlotListOnLogin(uid, epoch) {
        const { getDoc } = window.firebaseModules;
        const isStale = () => epoch !== authEpoch;
        const localNames = readJson(LOCAL_SLOT_NAMES_KEY, {});
        const snap = await getDoc(getSlotListDocRef(uid));
        if (isStale()) return false;
        const cloudSlots = snap.exists() && Array.isArray(snap.data().slots)
            ? snap.data().slots.filter((s) => s && typeof s.id === 'string')
            : null;
        slotListBase = parseSlotListDoc(snap.exists() ? snap.data() : null);

        if (!cloudSlots) {
            const ids = readLocalSlotList();
            const names = {};
            ids.forEach((id) => { if (localNames[id]) names[id] = localNames[id]; });
            // 先留住預設存檔與舊版清單。另有持有欄位的存檔要驗證後才加入雲端清單。
            useCloudSlotList(ids.filter((id) => id === 'default' || store.get(localKeyFor(id, OWNED_SLOT_KEY)) === null), names);
            cloudSlotListSynced = true;
            await writeSlotListToCloud();
            if (isStale()) return false;
            await uploadLocalSlotData(uid, ids, names, isStale);
        } else {
            const names = {};
            cloudSlots.forEach((s) => { if (s.name) names[s.id] = s.name; });
            useCloudSlotList(cloudSlots.map((s) => s.id), names);
            cloudSlotListSynced = true;
            await offerUploadLocalOnlySlots(uid, localNames, isStale);
        }
        if (isStale()) return false;

        restoreLastSlot();
        renderSlotOptions();
        return true;
    }

    // 第一次同步清單時，把清單中「本機有資料、雲端還沒有」的存檔一起上傳，
    // 避免其他裝置看到存檔名稱卻打開是空的
    async function uploadLocalSlotData(uid, ids, names, isStale) {
        for (const id of ids) {
            if (isStale()) return;
            if (!hasLocalSlot(id)) continue;
            try {
                await uploadSlotIfAbsent(uid, id, slotList.includes(id) ? undefined : names[id] || '');
            } catch (error) {
                if (isStale()) return;
                customAlert(`「${slotLabelOf(id)}」無法上傳，已保留本機存檔。${error.message}`);
            }
        }
    }

    // 雲端沒有這份存檔才上傳；在 transaction 裡檢查與寫入，
    // 兩台裝置同時第一次登入時不會互相覆蓋。回傳 true 代表有寫入
    async function uploadSlotIfAbsent(uid, id, addName) {
        const context = ownedContext;
        const { runTransaction } = window.firebaseModules;
        const ref = getCloudDocRef(uid, id);
        const data = readLocalSlotData(id);
        let localRoster;
        if (ownedSlot.isOwned(data)) {
            await enqueueOwned(context, () => context.ready ? context.roster : readOwnedRoster(context));
            try { localRoster = localOwnedStore.read(); } catch (error) {
                // 本機清單毀損時，只接受雲端已有完整對應的存檔。
                console.warn('[OWNED] 無法讀取本機角色對應', error);
            }
        }
        const { created, updatedList } = await runTransaction(db, async (tx) => {
            const saved = await tx.get(ref);
            const savedData = saved.exists() ? saved.data() : data;
            const needsBinding = ownedSlot.isOwned(savedData) && (!saved.exists() || addName !== undefined);
            const bindings = needsBinding || addName !== undefined ? await cloudBindings(tx, uid) : null;
            let resolved = savedData;
            if (needsBinding) {
                const roster = await readCloudOwnedRoster(tx, uid, saved.exists() ? savedData.ownedAccountId : undefined);
                resolved = ownedSlot.resolveBinding(savedData, roster,
                    saved.exists() || context.declinedLocalImport ? undefined : localRoster);
                checkBinding(bindings.slots, id, resolved.ownedAccountId);
            }
            checkOwnedContext(context);
            const lastUpdated = new Date();
            if (!saved.exists()) tx.set(ref, { ...resolved, version: 1, lastUpdated });
            if (addName === undefined || bindings.list.ids.includes(id)) return { created: !saved.exists() };
            const { snap, list } = bindings;
            const ids = [...list.ids, id];
            const names = { ...list.names, [id]: addName };
            const version = nextVersion(snap);
            tx.set(getSlotListDocRef(uid), {
                slots: ids.map((slotId) => ({ id: slotId, name: names[slotId] || '' })), version, lastUpdated
            });
            return { created: !saved.exists(), updatedList: { exists: true, ids, names, version, stamp: lastUpdated.getTime() } };
        });
        checkOwnedContext(context);
        if (updatedList) {
            slotListBase = updatedList;
            useCloudSlotList(updatedList.ids, updatedList.names);
        }
        return created;
    }

    async function loadOwnedLocalIntoCloud(uid, id, epoch) {
        const isCurrent = () => epoch === authEpoch && currentSlot === id;
        try {
            await uploadSlotIfAbsent(uid, id);
            const snap = await window.firebaseModules.getDoc(getCloudDocRef(uid, id));
            if (!isCurrent()) return;
            if (!snap.exists()) throw new Error('找不到剛上傳的雲端存檔。');
            const data = snap.data();
            rememberSlotDoc(id, data);
            applyData(data);
            cacheCloudData(uid, data);
            updateCloudStatus('online', `雲端就緒 (${getSelectedSlotText()})`);
        } catch (error) {
            if (!isCurrent()) return;
            ownedStorageError = '無法載入到雲端，已保留本機存檔。' + error.message;
            updateCloudStatus('offline', '目前顯示本機存檔');
        }
    }

    // 這台電腦有資料、但不在雲端清單的存檔：詢問是否加入雲端 (取消的話下次登入會再問)
    async function offerUploadLocalOnlySlots(uid, localNames, isStale) {
        const pending = getLocalSlotIdsWithData().filter((id) => !slotList.includes(id));
        if (pending.length === 0) return;

        const labelOf = (id) => localNames[id] || store.get(localKeyFor(id, 'recordName')) || id;
        const labels = pending.map((id) => `「${labelOf(id)}」`).join('、');
        const ok = await customConfirm(
            `這台電腦有 ${pending.length} 個存檔不在雲端清單中：${labels}。要加入雲端清單並上傳嗎？（按取消的話，下次登入會再詢問）`,
            '發現本機存檔'
        );
        if (!ok || isStale()) return;

        let added = 0;
        let kept = 0;
        for (const id of pending) {
            try {
                // 存檔和清單在同一筆交易寫入，下一個存檔就能查到新綁定。
                if (!(await uploadSlotIfAbsent(uid, id, labelOf(id)))) kept++;
                added++;
            } catch (error) {
                if (isStale()) return;
                customAlert(`「${labelOf(id)}」無法加入雲端，已保留本機存檔。${error.message}`);
            }
            if (isStale()) return;
        }
        if (added) customAlert(`已將 ${added} 個存檔加入雲端清單。`
            + (kept ? `其中 ${kept} 個已在雲端，保留雲端版本。` : ''));
    }

    // 切換存檔：先確認目前的修改已存好 (失敗時讓使用者選擇)，再載入新存檔
    // 回傳 true 代表已切換；false 代表取消 (下拉選單還原)。呼叫端要先取得 slotOpBusy
    async function changeSlotCore(newSlot, { skipSave = false } = {}) {
        // 1. 先儲存當前進度 (等進行中的存檔、再送未存的；刪除存檔後切換時不再存回被刪除的存檔)
        if (skipSave) {
            discardUnsaved();
        } else {
            const outcome = await ensureSaved('切換存檔');
            if (outcome === 'cancelled') {
                DOM.saveSlotSelect.value = currentSlot;
                return false;
            }
            if (outcome === 'discard') discardUnsaved();   // 已下載備份：清掉草稿與未存標記
        }

        detachSave();
        slotEpoch++;
        closeSlotModals();
        updateCloudStatus('saving', '切換存檔中...');

        // 2. 切換槽位並清空目前資料
        bootContext = null;
        currentSlot = newSlot;
        DOM.saveSlotSelect.value = newSlot;
        store.set(LAST_SELECTED_SLOT_KEY, currentSlot);
        clearMemoryData();
        savedRev = editRev;
        slotAttempts = [];

        // 3. 重新載入資料
        if (cloudActive()) {
            isCloudLoading = true;
            hasSaveDuringLoad = false;
            const uid = currentUser.uid;
            const epoch = authEpoch;
            try {
                const { getDoc } = window.firebaseModules;
                const docSnap = await getDoc(getCloudDocRef(uid));
                if (epoch !== authEpoch) return true;   // 載入期間登入狀態變了：交給登入 / 登出流程
                isCloudLoading = false;
                rememberSlotDoc(newSlot, docSnap.exists() ? docSnap.data() : null);

                if (docSnap.exists()) {
                    const data = docSnap.data();
                    applyData(data);
                    cacheCloudData(uid, data);
                    updateCloudStatus('online', `已載入: ${getSelectedSlotText()}`);
                } else {
                    // 該槽位尚無雲端資料，嘗試讀取本地
                    loadFromLocalStorage();
                    if (ownedSlot.isOwned(state)) {
                        isCloudLoading = true;
                        await loadOwnedLocalIntoCloud(uid, newSlot, epoch);
                        if (epoch !== authEpoch) return true;
                        isCloudLoading = false;
                    } else updateCloudStatus('online', `新存檔: ${getSelectedSlotText()}`);
                }
            } catch (e) {
                if (epoch !== authEpoch) return true;
                isCloudLoading = false;
                rememberSlotDoc(newSlot, null);   // 版本不明：之後存檔時雲端若已有資料就會當作衝突，重新載入
                console.error('[CLOUD] 切換讀取失敗', e);
                loadFromLocalStorage();
                if (ownedSlot.isOwned(state)) ownedStorageError = '無法讀取雲端存檔，已暫停編輯。';
                updateCloudStatus('offline', '切換讀取失敗，使用本地');
            }
        } else {
            loadFromLocalStorage();
        }

        // 無論成功或失敗，最後都要重新渲染
        renderAll();
        if (hasSaveDuringLoad) {
            hasSaveDuringLoad = false;
            customAlert('切換存檔期間做的修改沒有保存（畫面已換成載入的存檔內容），請重新操作。');
        }
        return true;
    }

    // 下拉選單切換存檔：載入中 / 登入狀態未確認 / 正在切換時一律擋下並還原選單
    async function changeSlot(newSlot, options) {
        if (slotOpBusy || ownedBusy || migrationBusy || blockedByAuth()) {
            DOM.saveSlotSelect.value = currentSlot;
            return false;
        }
        slotOpBusy = true;
        try {
            return await changeSlotCore(newSlot, options);
        } finally {
            slotOpBusy = false;
            refreshUpgradeButton();
        }
    }

    // SLOT_CREATE_BEGIN
    // 新增存檔並切換過去。存檔清單要先寫成功才切換，避免留下「有內容但清單裡找不到」的存檔；
    // 清單寫入失敗時讓使用者重試 (同一個 ID，重試不會多出存檔)，放棄就從清單拿掉。
    // 回傳 'ok' | 'cancelled' (使用者取消) | 'list-failed' (清單寫不進去，放棄重試) | 'interrupted' (期間登入狀態變了)
    async function createSlot(newSlotId) {
        const epoch = authEpoch;
        // 先確認目前的修改已存好；取消就什麼都不新增
        const outcome = await ensureSaved('新增存檔');
        if (outcome === 'cancelled') return 'cancelled';
        if (epoch !== authEpoch) return 'interrupted';
        const discardRev = outcome === 'discard' ? editRev : null;

        const dropFromList = () => {
            slotList = slotList.filter((id) => id !== newSlotId);
            // 回應遺失時雲端清單可能已有這個空存檔：當作這台看過再刪掉，三方合併才會把它拿掉
            if (!slotListBase.ids.includes(newSlotId)) slotListBase = { ...slotListBase, ids: [...slotListBase.ids, newSlotId] };
            return persistSlotList();
        };
        slotList.push(newSlotId);
        while (!(await persistSlotList())) {
            if (epoch !== authEpoch) return 'interrupted';
            const retry = await customConfirm(
                '存檔清單寫入失敗，新的存檔還沒有新增。請檢查網路或這台裝置的儲存空間，按「確認」再試一次，按「取消」就不新增。',
                '⚠️ 存檔清單寫入失敗'
            );
            if (epoch !== authEpoch) return 'interrupted';
            if (!retry) {
                await dropFromList();
                return 'list-failed';
            }
        }
        if (epoch !== authEpoch) return 'interrupted';
        if (!slotList.includes(newSlotId)) slotList.push(newSlotId);   // 同時有另一次清單合併換掉了 slotList
        renderSlotOptions();

        // 清單寫好才放棄未上傳的修改；期間又有新修改時不放棄，由切換存檔再問一次
        if (discardRev !== null && discardRev === editRev) discardUnsaved();
        if (!(await changeSlotCore(newSlotId))) {
            if (epoch !== authEpoch) return 'interrupted';
            await dropFromList();
            renderSlotOptions();
            return 'cancelled';
        }
        return epoch === authEpoch && currentSlot === newSlotId ? 'ok' : 'interrupted';
    }
    // SLOT_CREATE_END

    const SLOT_CREATE_FAILED = {
        'list-failed': '沒有新增存檔：存檔清單寫入失敗，請檢查網路或這台裝置的儲存空間後再試一次。',
        interrupted: '沒有新增存檔：登入狀態變了，請重新操作。'
    };

    async function addSlot() {
        if (slotOpBusy || ownedBusy || migrationBusy || blockedByAuth()) return;
        await addBoundSlot();
    }

    async function deleteSlot() {
        if (slotOpBusy || ownedBusy || migrationBusy || blockedByAuth()) return;
        slotOpBusy = true;
        try {
            await deleteSlotFlow();
        } finally {
            slotOpBusy = false;
            refreshUpgradeButton();
            if (saveBlocked) {   // 任何中途離開的路徑都要解除，並把還沒存的修改排回存檔
                saveBlocked = false;
                if (hasUnsaved()) scheduleSave();
            }
        }
    }

    async function deleteSlotFlow() {
        if (slotList.length <= 1) return customAlert('至少保留一個存檔！');
        if (currentSlot === 'default') return customAlert('無法刪除預設存檔，請先切換到其他存檔再進行操作，或直接使用「全部初始化」功能。');

        const slotName = getSelectedSlotText();
        if (!(await customConfirm(`確定要刪除「${slotName}」嗎？此操作無法復原。`))) return;

        const deletedSlot = currentSlot;
        const useCloud = cloudActive();

        // 登入時要再確認一次，才會連雲端資料一起刪除；按取消則完全不刪
        if (useCloud) {
            const ok = await customConfirm(
                `「${slotName}」在雲端也有資料，刪除後所有裝置都會看不到，而且無法復原。確定要連雲端一起刪除嗎？`,
                '再次確認：刪除雲端資料'
            );
            if (!ok) return;

            // 先擋住自動存檔 (含失敗重試、網路恢復)，等進行中的存檔結束再刪，避免刪除後又被寫回雲端
            saveBlocked = true;
            cancelPendingSave();
            if (savePromise && !(await waitForSave(savePromise))) {
                return customAlert('刪除失敗：上一次儲存還沒有回應，請檢查網路後再試一次。存檔沒有被刪除。');
            }
            if (currentSlot !== deletedSlot || !cloudActive()) return;   // 等待期間登入狀態變了
            const { uid } = currentUser;
            try {
                const { deleteDoc } = window.firebaseModules;
                await deleteDoc(getCloudDocRef(uid, deletedSlot));
            } catch (e) {
                console.error('[CLOUD] 刪除雲端存檔失敗', e);
                saveBlocked = false;
                if (hasUnsaved()) scheduleSave();   // 沒刪成：未存的修改照常排存檔
                return customAlert('刪除失敗：無法刪除雲端資料，請檢查網路後再試一次。存檔沒有被刪除。');
            }
            // 該存檔的所有草稿 (含別的分頁留下的) 一併移除，避免之後有人把它存回雲端而復活
            draftStore.removeSlot(uid, deletedSlot);
            sessionStorage.removeItem(getDataCacheKey(uid, deletedSlot));
            delete cloudSlotNames[deletedSlot];
        }

        // 這台電腦上的資料、本機清單與名稱也一併移除 (避免下次登入時被當成本機存檔再詢問上傳)
        clearLocalSlotData(deletedSlot);
        store.set(LOCAL_SLOT_LIST_KEY, JSON.stringify(readLocalSlotList().filter((id) => id !== deletedSlot)));
        const localNames = readJson(LOCAL_SLOT_NAMES_KEY, {});
        delete localNames[deletedSlot];
        store.set(LOCAL_SLOT_NAMES_KEY, JSON.stringify(localNames));

        slotList = slotList.filter((id) => id !== deletedSlot);
        const listSaved = await persistSlotList();

        await changeSlotCore('default', { skipSave: true });
        customAlert(listSaved
            ? `已刪除「${slotName}」。`
            : `已刪除「${slotName}」的資料，但${useCloud ? '雲端' : ''}存檔清單更新失敗，${useCloud ? '其他裝置' : '重新整理後'}可能仍會看到這個（已清空的）存檔。`);
    }


    // =====================================================
    // 5. 初始化與 Firebase 登入流程
    // =====================================================
    // ---- 草稿：接手、分組、補存 ----
    // 列出某帳號的草稿，並接手 (claim) 已關閉分頁留下的：還活著的分頁的草稿不碰，由該頁自己處理
    async function collectDrafts(uid) {
        const pageIds = [...new Set(draftStore.list(uid).map((d) => d.pageId))];
        const usable = new Set();
        await Promise.all(pageIds.map(async (id) => { if (await claimPage(id)) usable.add(id); }));
        // 接手期間可能又有新的修改寫成草稿，所以接手完再列一次
        return draftStore.list(uid).filter((d) => usable.has(d.pageId) || isMyDraft(d));
    }

    // 某帳號除了畫面上這份之外、沒有分頁在用的草稿 (登出前要一併處理)
    async function findOrphanDrafts(uid) {
        const others = draftStore.list(uid).filter((d) => d.pageId !== pageId || d.slot !== currentSlot);
        const usable = new Set();
        await Promise.all([...new Set(others.map((d) => d.pageId))].map(async (id) => { if (await claimPage(id)) usable.add(id); }));
        return others.filter((d) => usable.has(d.pageId));
    }

    const groupBySlot = (drafts) => {
        const groups = new Map();
        drafts.forEach((d) => groups.set(d.slot, [...(groups.get(d.slot) || []), d]));
        return groups;
    };

    // 同存檔的其他草稿 (rest)：內容和雲端、也和選中的那份都不同才需要另外備份
    const restNeedingBackup = (rest, chosen, cloudData) =>
        rest.filter((d) => !sameData(d.data, cloudData) && !sameData(d.data, chosen.data));

    // 把草稿下載成一個備份檔：一份用單一存檔格式；多份用「全部存檔」格式 (載入備份時可選要哪一份)
    function downloadDraftBackups(entries) {
        const stamp = dateStamp(true);
        if (entries.length === 1) {
            const { data } = entries[0];
            downloadJson(normalizeData(data), `${data.recordName || '果實分配'}_衝突備份_${stamp}.json`);
            return;
        }
        const seen = {};
        const slots = entries.map(({ slot, data }) => {
            seen[slot] = (seen[slot] || 0) + 1;
            const label = slotLabelOf(slot);
            return { name: seen[slot] > 1 ? `${label}（草稿 ${seen[slot]}）` : label, data: normalizeData(data) };
        });
        downloadJson({ type: ALL_SLOTS_TYPE, exportedAt: new Date().toISOString(), slots }, `果實分配_衝突備份_${stamp}.json`);
    }

    // 其他存檔的草稿：在雲端 transaction 裡判斷能不能套用，可以就直接寫入 (version + 1)
    async function resumeDraftOnCloud(uid, slot, draft) {
        const { runTransaction } = window.firebaseModules;
        const ref = getCloudDocRef(uid, slot);
        return runTransaction(db, async (tx) => {
            const snap = await tx.get(ref);
            const cloudData = snap.exists() ? snap.data() : null;
            const decision = decideDraft(draft, cloudData, compareOptions);
            if (decision === 'apply') {
                await setSlotDocument(tx, ref, { ...normalizeData(draft.data), version: nextVersion(snap), lastUpdated: new Date() },
                    snap.exists(), uid, slot);
            }
            return { decision, cloudData };
        });
    }

    // 登入後處理「目前存檔以外」的草稿。失敗 (斷網) 的草稿留著；衝突的放進 backups；處理完的放進 removable
    async function resumeOtherSlotDrafts(uid, groups, { backups, removable, notices, isStale }) {
        for (const [slot, group] of groups) {
            if (isStale()) return;
            const { chosen, rest } = pickNewest(group);

            // 在離線時新增、還沒進雲端清單的存檔：先把存檔加回清單再補存
            if (chosen.base && chosen.base.exists === false && !slotList.includes(slot)) {
                slotList.push(slot);
                if (chosen.data.recordName) cloudSlotNames[slot] = chosen.data.recordName;
                if (!(await persistSlotList())) {
                    slotList = slotList.filter((id) => id !== slot);
                    continue;
                }
                renderSlotOptions();
            }

            let outcome;
            try {
                outcome = await resumeDraftOnCloud(uid, slot, chosen);
            } catch (e) {
                console.error('[CLOUD] 其他存檔的草稿補存失敗', slot, e);
                continue;   // 草稿留著，下次登入再試
            }
            const cloudAfter = outcome.decision === 'apply' ? chosen.data : outcome.cloudData;
            if (outcome.decision === 'conflict') backups.push(chosen);
            else if (outcome.decision === 'apply') notices.push(`其他存檔【${slotLabelOf(slot)}】`);
            backups.push(...restNeedingBackup(rest, chosen, cloudAfter));
            removable.push(...group);
        }
    }

    // ---- 登入 / 登出 ----
    // 沒有頭像時用名字縮寫在本機畫一張，不把名字送到外站
    // AVATAR_BEGIN
    function initialsAvatar(displayName) {
        const words = String(displayName || 'User').trim().split(/\s+/);
        const text = (words.length > 1 ? words.slice(0, 2).map((w) => Array.from(w)[0]) : Array.from(words[0]).slice(0, 2)).join('').toUpperCase();
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#2f7fd8"/><text x="32" y="33" fill="#fff" font-family="sans-serif" font-size="27" text-anchor="middle" dominant-baseline="central">${escapeHtml(text)}</text></svg>`;
        return `data:image/svg+xml,${encodeURIComponent(svg)}`;
    }
    // AVATAR_END

    function renderAuthUI(userData) {
        if (userData && DOM.userInfo) {
            DOM.userInfo.style.display = 'flex';
            DOM.userDisplayName.textContent = userData.displayName || '使用者';
            DOM.userAvatar.src = userData.photoURL || initialsAvatar(userData.displayName);
        } else if (DOM.userInfo) {
            DOM.userInfo.style.display = 'none';
        }
        if (DOM.loginBtn) DOM.loginBtn.style.display = userData ? 'none' : 'inline-block';
    }

    function readCachedUser() {
        try {
            const cached = JSON.parse(sessionStorage.getItem(USER_CACHE_KEY));
            return cached && cached.uid ? cached : null;
        } catch (e) {
            return null;
        }
    }

    function readCachedSlotData(uid, slot) {
        try {
            const raw = sessionStorage.getItem(getDataCacheKey(uid, slot));
            return raw ? JSON.parse(raw) : null;
        } catch (e) {
            return null;
        }
    }

    // 重新整理後、登入還沒確認前要顯示什麼：先接手該帳號的草稿 (有草稿才等)，
    // 目前存檔的草稿比快取新 (快取是草稿的基底或草稿自己送出過的版本) 就顯示草稿，否則顯示快取。
    // 回傳 { data, fromDraft, adopted } 或 null (沒有可顯示的)，並設定 bootContext
    async function prepareBootContext(cachedUser) {
        const uid = cachedUser.uid;
        const cacheData = readCachedSlotData(uid, currentSlot);
        const drafts = draftStore.list(uid).length > 0 ? await collectDrafts(uid) : [];
        const { chosen } = pickNewest(drafts.filter((d) => d.slot === currentSlot));
        if (chosen && (!cacheData || decideDraft(chosen, cacheData, compareOptions) === 'apply')) {
            bootContext = { uid, slot: currentSlot, base: chosen.base, attempts: chosen.attempts };
            return { data: chosen.data, fromDraft: true, adopted: chosen };
        }
        if (cacheData) {
            bootContext = { uid, slot: currentSlot, base: versionOf(cacheData), attempts: [] };
            return { data: cacheData, fromDraft: false, adopted: null };
        }
        return null;
    }

    // 從 sessionStorage 快取 (或草稿) 立即還原畫面 (不用等 Firebase)
    function checkAuthCache(cachedUser, boot) {
        if (!cachedUser) return;
        renderAuthUI(cachedUser);
        if (!boot) return;

        try {
            applyData(boot.data);
            dataOwnerUid = cachedUser.uid;
            updateTitle();
            renderSlotOptions();
            renderAll();
            if (boot.fromDraft) {
                // 把接手的草稿改寫成這頁自己的，之後這頁的修改才不會和舊草稿重複
                editRev++;
                if (writeCurrentDraft()) {
                    draftStore.remove(boot.adopted.key);
                } else {
                    savedRev = editRev;   // 舊草稿還在，登入後照常處理；這裡不算沒有保底
                    draftOk = true;
                }
                updateCloudStatus('offline', '尚未確認登入，上次未上傳的修改已還原，確認後自動上傳');
            } else {
                updateCloudStatus('online', '雲端就緒 (快取)');
                console.log('[Optimization] 已從快取恢復資料，無需等待 Firebase');
            }
        } catch (e) {
            console.warn('[Cache] 快取解析失敗，清除快取', e);
            sessionStorage.removeItem(USER_CACHE_KEY);
            bootContext = null;
            dataOwnerUid = null;
        }
    }

    // 換帳號 (含「快取是甲、實際登入是乙」)：畫面上甲的資料與快取先清掉，甲的草稿留在本機不動
    function releaseOtherAccount(oldUid) {
        detachSave();
        rescueUnsaved();
        clearMemoryData();
        clearCloudDataCache();
        currentUser = null;
        isCloudMode = false;
        bootContext = null;
        dataOwnerUid = null;
        savedRev = editRev;
        slotAttempts = [];
        draftOk = true;
        slotDocBase = { slot: null, exists: false };
        // 先換回這台電腦的本機清單與資料 (和登出相同)，乙的雲端資料載入完才會換成乙的
        useLocalSlotList();
        restoreLastSlot();
        renderSlotOptions();
        loadFromLocalStorage();
        renderAll();
        if (draftStore.list(oldUid).length > 0) {
            customAlert('上一個帳號有尚未上傳的修改，已保留在這台裝置（畫面上看不到）。用原本的帳號再登入時會自動補存。');
        }
    }

    // epoch 過期 (載入期間登入狀態又變了) 就停手，不能把甲的清單或資料寫到乙
    async function handleUserLogin(user, epoch) {
        const uid = user.uid;
        const isStale = () => epoch !== authEpoch;
        authSettled = true;

        const previousUid = dataOwnerUid || (currentUser ? currentUser.uid : null);
        if (previousUid && previousUid !== uid) releaseOtherAccount(previousUid);

        currentUser = user;
        isCloudMode = true;
        isCloudLoading = true;
        openOwnedStore(user, { refresh: false });

        // 若已有資料 (來自 sessionStorage 快取)，不顯示 Loading
        if (state.characters.length === 0) updateCloudStatus('saving', '正在從雲端載入...');

        try {
            // 先同步存檔清單 (可能會切換 currentSlot)，再讀取目前存檔的資料
            const slotBefore = currentSlot;
            if (!(await syncSlotListOnLogin(uid, epoch))) return;
            if (currentSlot !== slotBefore) {
                rescueUnsaved();
                savedRev = editRev;
                draftOk = true;
                clearMemoryData();
                bootContext = null;
            }

            const { getDoc } = window.firebaseModules;
            const docSnap = await getDoc(getCloudDocRef(uid));
            if (isStale()) return;
            const drafts = await collectDrafts(uid);
            if (isStale()) return;

            // ---- 以下到 isCloudLoading = false 之間不能有 await，避免漏掉新寫入的草稿 ----
            const cloudData = docSnap.exists() ? docSnap.data() : null;
            rememberSlotDoc(currentSlot, cloudData);
            slotAttempts = [];
            bootContext = null;
            rescueUnsaved();
            savedRev = editRev;   // 畫面即將換成雲端 (或草稿) 的內容，之前的未存標記作廢，草稿由下面處理

            const group = drafts.filter((d) => d.slot === currentSlot);
            const { chosen, rest } = pickNewest(group);
            const decision = chosen ? decideDraft(chosen, cloudData, compareOptions) : null;
            const backups = [];
            let removable = [];
            const notices = [];
            if (chosen) {
                if (decision === 'conflict') backups.push(chosen);
                backups.push(...restNeedingBackup(rest, chosen, cloudData));
                removable = [...group];
            }
            isCloudLoading = false;

            let retainedEdits = false;   // 載入期間的修改還留在畫面上 (沒被取代)
            if (decision === 'apply') {
                // 草稿的基底是雲端現在的版本 (或雲端是這份草稿自己送出的)：套用草稿並補存
                applyData(chosen.data);
                slotAttempts = [...chosen.attempts];
                editRev++;
                if (cloudData) cacheCloudData(uid, cloudData);
                // 先寫成自己的草稿成功才刪舊的；寫失敗就留著舊的，存檔成功後一起刪
                if (writeCurrentDraft()) {
                    const mine = draftStore.list(uid).find((d) => d.pageId === pageId && d.slot === currentSlot);
                    removable = removable.filter((d) => !mine || d.key !== mine.key);
                } else {
                    removable = [...backups];
                    group.filter((d) => !backups.includes(d)).forEach((d) => adoptedDraftKeys.set(d.key, { uid, slot: d.slot }));
                }
                updateTitle();
                updateCloudStatus('saving', `補存上次未上傳的修改 (${getSelectedSlotText()})...`);
                renderAll();
                notices.push('目前存檔');
                scheduleSave(200);
            } else if (cloudData) {
                // 以雲端資料為準 (載入期間的編輯會被雲端資料取代)
                cacheCloudData(uid, cloudData);
                applyData(cloudData);
                updateCloudStatus('online', `雲端就緒 (${getSelectedSlotText()})`);
                renderAll();
            } else if (hasLocalSlot(currentSlot)) {
                // 雲端無資料：把瀏覽器本地資料備份上雲端 (與切換存檔時相同，改用本機資料)
                loadFromLocalStorage();
                if (ownedSlot.isOwned(state)) {
                    isCloudLoading = true;
                    await loadOwnedLocalIntoCloud(uid, currentSlot, epoch);
                    if (isStale()) return;
                    isCloudLoading = false;
                } else if (!ownedStorageError) {
                    saveData();
                    customAlert(`歡迎！已自動將您原本在瀏覽器的資料備份至雲端帳號 (${user.uid})。`);
                }
                renderAll();
            } else {
                updateTitle();
                updateCloudStatus('online', '雲端就緒 (新資料)');
                renderAll();
                if (hasSaveDuringLoad) {   // 載入期間的編輯還在畫面上，補存
                    retainedEdits = true;
                    hasSaveDuringLoad = false;
                    saveData();
                }
            }
            dataOwnerUid = uid;

            // 其他存檔的草稿 (離線時改了別的存檔，或別的分頁留下的)
            const others = groupBySlot(drafts.filter((d) => d.slot !== currentSlot));
            await resumeOtherSlotDrafts(uid, others, { backups, removable, notices, isStale });
            if (isStale()) return;   // 登入狀態又變了：草稿都留著，不在別的帳號底下下載或刪除

            // 無法直接套用的草稿：下載成一個備份檔再刪除
            if (backups.length > 0) {
                downloadDraftBackups(backups.map((d) => ({ slot: d.slot, data: d.data })));
                const labels = [...new Set(backups.map((d) => `【${slotLabelOf(d.slot)}】`))].join('、');
                customAlert(`${CONFLICT_PREFIX}這台裝置上有 ${backups.length} 份尚未上傳的修改無法直接套用 (${labels})，已下載成一個備份檔（檔名含「衝突備份」），請確認內容後再決定要不要載入。`, '雲端資料已更新');
            }
            // 處理期間又寫了新內容的 (同 key、savedAt 或 rev 不同) 不能刪
            const stored = new Map(draftStore.list(uid).map((d) => [d.key, d]));
            removable.forEach((d) => {
                const now = stored.get(d.key);
                if (now && now.savedAt === d.savedAt && now.rev === d.rev) draftStore.remove(d.key);
            });

            if (notices.length > 0) customAlert(`上次有尚未上傳的修改，已恢復並補存：${notices.join('、')}。`);
            if (!retainedEdits && hasSaveDuringLoad) {
                hasSaveDuringLoad = false;
                customAlert('載入完成前做的修改沒有保存（畫面已換成載入的資料），請重新操作。');
            }
        } catch (e) {
            if (isStale()) return;
            isCloudLoading = false;
            console.error('[CLOUD] 讀取雲端資料錯誤', e);
            // 雲端讀取失敗：改回本機清單與本機資料 (草稿留在本機，連線後重新整理會自動補存)
            detachSave();
            rescueUnsaved();
            bootContext = null;
            dataOwnerUid = null;
            savedRev = editRev;
            slotAttempts = [];
            draftOk = true;
            useLocalSlotList();
            restoreLastSlot();
            renderSlotOptions();
            loadFromLocalStorage();
            renderAll();
            isCloudMode = false;
            updateTitle();
            updateCloudStatus('offline', '雲端讀取錯誤');
            if (draftStore.list(uid).length > 0) {
                customAlert('有尚未上傳的修改保留在這台裝置，恢復連線後重新整理會自動補存。');
            }
            if (hasSaveDuringLoad) {
                hasSaveDuringLoad = false;
                customAlert('載入完成前做的修改沒有保存（畫面已換成這台電腦的資料），請重新操作。');
            }
        }
    }

    // 清除所有雲端資料快取 (登出後不留在這台電腦上)
    function clearCloudDataCache() {
        Object.keys(sessionStorage)
            .filter((key) => key.startsWith(DATA_CACHE_PREFIX) || key.startsWith(SLOT_LIST_CACHE_PREFIX))
            .forEach((key) => sessionStorage.removeItem(key));
    }

    // 未登入 / 登出：畫面上的雲端資料一律換回這台電腦的本機 (離線) 資料
    function handleUserLogout() {
        authSettled = true;
        detachSave();
        const owner = ownerUid() || dataOwnerUid;
        if (owner && !(logoutIntent && logoutIntent.discard)) {
            // 不是在這頁選擇放棄 (例如其他分頁登出)：有未存的修改就留在本機 (綁帳號，畫面看不到，同帳號再登入自動補存)
            if (!rescueUnsaved() && draftStore.list(owner).length > 0) {
                customAlert('已登出。有尚未上傳的修改保留在這台裝置（畫面上看不到），用同一個帳號再登入時會自動補存。');
            }
        }
        currentUser = null;
        isCloudMode = false;
        isCloudLoading = false;
        bootContext = null;
        dataOwnerUid = null;
        savedRev = editRev;
        slotAttempts = [];
        draftOk = true;
        slotDocBase = { slot: null, exists: false };
        clearCloudDataCache();
        useLocalSlotList();
        restoreLastSlot();
        renderSlotOptions();
        updateCloudStatus('offline', '未偵測到帳戶 (離線模式)');
        loadFromLocalStorage();
        renderAll();
        if (hasSaveDuringLoad) {
            hasSaveDuringLoad = false;
            customAlert('載入完成前做的修改沒有保存（畫面已換成這台電腦的資料），請重新操作。');
        }
    }

    function setupAuthListener() {
        db = window.firebaseDb;
        auth = window.firebaseAuth;
        envAppId = window.envAppId || 'default-app-id';

        window.onAuthStateChanged(auth, async (user) => {
            const epoch = ++authEpoch;
            ownedContext = null;
            closeSlotModals();
            toggleModal($('ownedUpgradeModal'), false);
            if (user) {
                const userData = { uid: user.uid, displayName: user.displayName, photoURL: user.photoURL };
                safeSessionSet(USER_CACHE_KEY, JSON.stringify(userData));
                renderAuthUI(userData);
                await handleUserLogin(user, epoch);
            } else {
                sessionStorage.removeItem(USER_CACHE_KEY);
                renderAuthUI(null);
                handleUserLogout();
            }
            if (epoch === authEpoch) {
                if (user) refreshOwnedStore();
                else openOwnedStore(null);
            }
        });
    }

    // 等待 Firebase SDK 載入 (Polling)
    // 沒載入 shared.js 時退回簡單輪詢 (100ms × 50 次 = 5 秒)
    function waitForFirebase() {
        const ready = () => !!(window.firebaseApp && window.firebaseAuth);
        const wait = window.MSShared && window.MSShared.waitFor
            ? window.MSShared.waitFor(ready, { interval: 100, timeout: 5000 })
            : new Promise((resolve) => {
                let retries = 0;
                const tick = () => {
                    if (ready()) return resolve(true);
                    if (retries >= 50) return resolve(false);
                    retries += 1;
                    setTimeout(tick, 100);
                };
                tick();
            });
        wait.then((ok) => {
            if (ok) {
                setupAuthListener();
                return;
            }
            console.warn('[INIT] Firebase SDK 載入超時，降級為離線模式');
            authSettled = true;
            if (bootContext) {
                // 畫面上是快取 / 草稿的內容：不碰本機存檔，修改繼續寫成草稿，連線後重新整理會自動補存
                updateCloudStatus('offline', '雲端連線逾時 (離線)，修改會保留在這台裝置，連線後重新整理會自動補存');
                return;
            }
            openOwnedStore(null);
            if (state.characters.length === 0) {
                loadFromLocalStorage();
                renderAll();
                updateTitle();
                if (hasSaveDuringLoad) {
                    hasSaveDuringLoad = false;
                    customAlert('載入完成前做的修改沒有保存（畫面已換成這台電腦的資料），請重新操作。');
                }
            }
        });
    }

    async function initApp() {
        // 已登入過 (有快取)：先套用快取的雲端存檔清單，再還原上次的存檔
        const cachedUser = readCachedUser();
        if (cachedUser) restoreCachedCloudSlotList(cachedUser.uid);
        restoreLastSlot();

        let boot = null;
        if (cachedUser) {
            try {
                boot = await prepareBootContext(cachedUser);
            } catch (e) {
                console.error('[DRAFT] 還原草稿失敗', e);
                bootContext = null;
            }
        }
        checkAuthCache(cachedUser, boot);
        renderSlotOptions();

        waitForFirebase();
    }


    // =====================================================
    // 6. Modal (提示 / 確認 / 輸入)
    // =====================================================
    function toggleModal(modal, show) {
        if (show) modal.classList.add('show');
        else {
            modal.classList.remove('show');
            if (modal.id === 'ownedUpgradeModal') {
                upgradeRevision++;
                const backup = $('ownedBackupLink');
                for (const link of backup.querySelectorAll('a')) URL.revokeObjectURL(link.href);
                backup.replaceChildren();
            }
        }
    }

    function closeSlotModals() {
        for (const modal of [DOM.gachaImportModal, DOM.fruitTransferModal, DOM.pullFruitModal, $('ownedJoinModal')]) {
            toggleModal(modal, false);
        }
    }

    // 提示視窗已開著時 (例如自動合併的通知後緊接著其他提示)，新訊息接在後面，不會蓋掉前一則
    function customAlert(message, title = '提示') {
        const msgEl = $('alertMessage');
        msgEl.style.whiteSpace = 'pre-line';
        if (DOM.alertModal.classList.contains('show')) {
            msgEl.textContent += `\n\n${message}`;
            return;
        }
        $('alertTitle').textContent = title;
        msgEl.textContent = message;
        toggleModal(DOM.alertModal, true);
        $('alertOkBtn').onclick = () => toggleModal(DOM.alertModal, false);
    }

    function customConfirm(message, title = '請確認') {
        $('confirmTitle').textContent = title;
        $('confirmMessage').textContent = message;
        toggleModal(DOM.confirmModal, true);

        return new Promise((resolve) => {
            $('confirmCancelBtn').onclick = () => { toggleModal(DOM.confirmModal, false); resolve(false); };
            $('confirmOkBtn').onclick = () => { toggleModal(DOM.confirmModal, false); resolve(true); };
        });
    }

    // 多選一視窗：choices = [{ value, label, cls }]，按 × 或視窗外面時回傳 null
    function customChoice(message, title, choices) {
        $('choiceTitle').textContent = title;
        $('choiceMessage').textContent = message;
        const box = $('choiceButtons');
        box.innerHTML = '';
        const modal = $('choiceModal');
        toggleModal(modal, true);

        return new Promise((resolve) => {
            const finish = (value) => {
                toggleModal(modal, false);
                modal.onclick = null;
                resolve(value);
            };
            choices.forEach(({ value, label, cls }) => {
                const btn = document.createElement('button');
                btn.className = `btn ${cls || 'btn-blue'}`;
                btn.textContent = label;
                btn.onclick = () => finish(value);
                box.appendChild(btn);
            });
            modal.querySelector('.close-modal').onclick = () => finish(null);
            modal.onclick = (e) => { if (e.target === modal) finish(null); };
        });
    }

    function customInput(message, defaultValue = '') {
        $('inputTitle').textContent = '輸入';
        $('inputMessage').textContent = message;
        const inputField = $('inputField');
        inputField.value = defaultValue;

        toggleModal(DOM.inputModal, true);
        inputField.focus();

        const cancelBtn = $('inputCancelBtn');
        const okBtn = $('inputOkBtn');

        return new Promise((resolve) => {
            const finish = (value) => {
                toggleModal(DOM.inputModal, false);
                cancelBtn.onclick = null;
                okBtn.onclick = null;
                resolve(value);
            };
            cancelBtn.onclick = () => finish(null);
            okBtn.onclick = () => finish(inputField.value.trim());
            inputField.onkeydown = (e) => { if (isEnterKey(e)) okBtn.click(); };
        });
    }


    // =====================================================
    // 7. 資料計算 (不碰 DOM)
    // =====================================================
    function getAllFruits() {
        if (!state.fruitCategories || typeof state.fruitCategories !== 'object') return [];
        return Object.values(state.fruitCategories).flat();
    }

    // 果實下拉選單的 <option> HTML：果實清單沒變就重用上次結果
    let fruitOptionsCache = { key: null, html: '' };
    function getFruitOptionsHtml() {
        const fruits = getAllFruits();
        const key = fruits.join('\u0000');
        if (fruitOptionsCache.key !== key) {
            fruitOptionsCache = {
                key,
                html: fruits.map((f) => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('')
            };
        }
        return fruitOptionsCache.html;
    }

    function isCharacterCompleted(charName) {
        const assigned = state.fruitAssignments[charName] || [];
        const obtained = state.fruitObtained[charName] || [];
        let hasAssignment = false;
        let allDone = true;
        for (let i = 0; i < FRUITS_PER_CHAR; i++) {
            if (assigned[i]) {
                hasAssignment = true;
                if (!obtained[i]) {
                    allDone = false;
                    break;
                }
            }
        }
        return hasAssignment && allDone;
    }

    function getUnassignedFruitCount(charName) {
        const assigned = state.fruitAssignments[charName] || [];
        const obtained = state.fruitObtained[charName] || [];
        let count = 0;
        for (let i = 0; i < FRUITS_PER_CHAR; i++) {
            if (assigned[i] && !obtained[i]) count++;
        }
        return count;
    }

    function getFilteredCharacters() {
        if (!DOM.hideCompletedCheckbox.checked) return state.characters;
        return state.characters.filter((charName) => !isCharacterCompleted(charName));
    }

    function getUncompletedCharacterCount() {
        return state.characters.filter((charName) => !isCharacterCompleted(charName)).length;
    }

    // 各果實的「分配數 / 已獲得數」(只計算仍存在於角色清單的角色)
    function getFruitUsageData() {
        const usageMap = {};
        state.characters.forEach((char) => {
            const assigned = state.fruitAssignments[char] || [];
            const obtained = state.fruitObtained[char] || [];
            assigned.forEach((fruitName, idx) => {
                if (!fruitName) return;
                if (!usageMap[fruitName]) usageMap[fruitName] = { total: 0, obtained: 0 };
                usageMap[fruitName].total++;
                if (obtained[idx]) usageMap[fruitName].obtained++;
            });
        });
        return usageMap;
    }

    // 總庫存 = 英雄 BANK + 倉庫角色
    function getTotalStockCounts() {
        const stockCounts = {};
        state.bankAssignments.forEach((fruitName) => {
            if (fruitName) stockCounts[fruitName] = (stockCounts[fruitName] || 0) + 1;
        });
        state.storageCharacters.forEach((char) => {
            (state.storageAssignments[char] || []).forEach((f) => {
                if (f) stockCounts[f] = (stockCounts[f] || 0) + 1;
            });
        });
        return stockCounts;
    }

    function getNeededCharacterSlots(fruitName) {
        const neededSlots = [];
        state.characters.forEach((charName) => {
            const assigned = state.fruitAssignments[charName] || [];
            const obtained = state.fruitObtained[charName] || [];
            assigned.forEach((assignedFruit, index) => {
                if (assignedFruit === fruitName && !obtained[index]) {
                    neededSlots.push({ char: charName, slot: index + 1, slotText: `果實 ${index + 1}` });
                }
            });
        });
        return neededSlots;
    }

    function getAvailableDestinationSlots(fruitName) {
        const slots = { main: getNeededCharacterSlots(fruitName), bank: [], storage: [] };

        for (let i = 0; i < BANK_SLOTS; i++) {
            if (!state.bankAssignments[i]) {
                slots.bank.push({ id: i, name: `鳥籠 ${i + 1}`, text: `鳥籠 ${i + 1} (空)` });
            }
        }

        state.storageCharacters.forEach((charName) => {
            const assigned = state.storageAssignments[charName] || [];
            for (let index = 0; index < FRUITS_PER_CHAR; index++) {
                if (!assigned[index]) {
                    slots.storage.push({
                        id: [charName, index],
                        name: charName,
                        slotText: `果實 ${index + 1} (空)`,
                        text: `${characterLabel(charName)} / 果實 ${index + 1} (空)`
                    });
                }
            }
        });
        return slots;
    }


    // =====================================================
    // 8. 果實轉移
    // =====================================================

    // 目標選單只選「容器 (角色 / 鳥籠)」，欄位自動使用該容器第一個可用的位置
    // (主力角色：第一個分配到此果實且未獲得的欄位；倉庫角色：第一個空欄位)
    function populateTargetGroups(destinations, groupKey, countSuffix, getSlotIndex) {
        const groups = new Map();
        destinations.forEach((slot) => {
            const key = slot[groupKey];
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(slot);
        });

        groups.forEach((slots, name) => {
            transferTargetSlots.set(name, getSlotIndex(slots[0]));
            addNameOption(DOM.transferTargetSelect, name, () => `${characterText(name)} (${slots.length} ${countSuffix})`);
        });
        if (groups.size === 1) DOM.transferTargetSelect.value = [...groups.keys()][0];
    }

    function loadDestinationTypes(fruitName) {
        const allDestinations = getAvailableDestinationSlots(fruitName);
        const hasMain = allDestinations.main.length > 0;
        const hasBank = allDestinations.bank.length > 0;
        const hasStorage = allDestinations.storage.length > 0;

        DOM.transferDestinationType.innerHTML = '<option value="">-- 請選擇目標類型 --</option>';
        if (hasMain) DOM.transferDestinationType.innerHTML += `<option value="main">主力角色 (填補空缺) (${allDestinations.main.length} 需)</option>`;
        if (hasBank) DOM.transferDestinationType.innerHTML += `<option value="bank">英雄 BANK (空閒鳥籠) (${allDestinations.bank.length} 空)</option>`;
        if (hasStorage) DOM.transferDestinationType.innerHTML += `<option value="storage">倉庫角色 (空閒果實欄位) (${allDestinations.storage.length} 空)</option>`;

        DOM.transferTargetSelect.innerHTML = '';
        transferTargetSlots.clear();
        DOM.transferTargetContainer.style.display = 'none';

        DOM.transferDestinationType.onchange = () => {
            const type = DOM.transferDestinationType.value;
            DOM.transferTargetSelect.innerHTML = '';
            transferTargetSlots.clear();
            DOM.transferTargetContainer.style.display = 'none';

            if (!type) return;

            const destinations = allDestinations[type];
            DOM.transferTargetContainer.style.display = 'block';

            if (type === 'bank') {
                transferTargetLabel.textContent = '目標鳥籠:';
                addOption(DOM.transferTargetSelect, '', '請選擇空閒鳥籠');
                destinations.forEach((slot) => {
                    transferTargetSlots.set(String(slot.id), 0);
                    addOption(DOM.transferTargetSelect, slot.id, slot.text);
                });
                if (destinations.length === 1) DOM.transferTargetSelect.value = destinations[0].id;

            } else if (type === 'main') {
                transferTargetLabel.textContent = '目標主力角色:';
                addOption(DOM.transferTargetSelect, '', '請選擇角色');
                populateTargetGroups(destinations, 'char', '需', (slot) => slot.slot - 1);

            } else if (type === 'storage') {
                transferTargetLabel.textContent = '目標倉庫角色:';
                addOption(DOM.transferTargetSelect, '', '請選擇倉庫角色');
                populateTargetGroups(destinations, 'name', '空位', (slot) => slot.id[1]);
            }
        };

        if (!hasMain && !hasBank && !hasStorage) {
            DOM.transferDestinationType.innerHTML = '<option value="">無可用目標</option>';
            DOM.transferDestinationType.disabled = true;
        } else {
            DOM.transferDestinationType.disabled = false;
        }
    }

    function initTransferModal(fruitName, sourceType, sourceIdentifier) {
        currentTransfer.sourceType = '';
        currentTransfer.fruitName = '';
        currentTransfer.sourceIndex = -1;

        DOM.transferTargetContainer.style.display = 'none';
        DOM.transferDestinationType.value = '';
        DOM.storageSourceSelector.style.display = 'none';
        DOM.transferTargetSelect.innerHTML = '';
        transferTargetSlots.clear();

        if (sourceType === 'storage' && fruitName === null) {
            // 從倉庫角色移出：先選要移出哪一顆果實
            const charName = sourceIdentifier;
            const assigned = state.storageAssignments[charName] || [];

            storageSourceSlots = {};
            let slotCount = 0;
            assigned.forEach((fruit, index) => {
                if (fruit) {
                    slotCount++;
                    storageSourceSlots[`${charName}_${index}`] = {
                        fruitName: fruit,
                        slotIndex: index,
                        text: `果實 ${index + 1} (${fruit})`
                    };
                }
            });

            if (slotCount === 0) return customAlert(`倉庫角色「${characterLabel(charName)}」目前沒有持有任何果實。`);

            DOM.storageSourceSelector.style.display = 'block';
            setNameMessage(DOM.transferSourceMessage, () => `來源：倉庫角色「${characterText(charName)}」`);
            DOM.transferDestinationType.disabled = true;

            DOM.storageSourceSlotSelect.innerHTML = '';
            addOption(DOM.storageSourceSlotSelect, '', '-- 請選擇要移出的果實 --');
            Object.keys(storageSourceSlots).forEach((key) => {
                const slot = storageSourceSlots[key];
                const destinations = getAvailableDestinationSlots(slot.fruitName);
                if (destinations.main.length > 0 || destinations.bank.length > 0 || destinations.storage.length > 0) {
                    addOption(DOM.storageSourceSlotSelect, key, slot.text);
                }
            });

            if (DOM.storageSourceSlotSelect.options.length <= 1) {
                return customAlert(`倉庫角色「${characterLabel(charName)}」上所有果實都無處可轉移 (主力已獲或庫存已滿)。`);
            }

            DOM.storageSourceSlotSelect.onchange = () => {
                const selectedKey = DOM.storageSourceSlotSelect.value;
                if (selectedKey) {
                    const slot = storageSourceSlots[selectedKey];
                    currentTransfer.sourceType = 'storage';
                    currentTransfer.fruitName = slot.fruitName;
                    currentTransfer.sourceIndex = [charName, slot.slotIndex];
                    setNameMessage(DOM.transferSourceMessage, () => `來源：倉庫角色「${characterText(charName)}」的果實 ${slot.slotIndex + 1} (「${slot.fruitName}」)`);

                    DOM.transferDestinationType.disabled = false;
                    DOM.transferDestinationType.value = '';
                    DOM.transferTargetContainer.style.display = 'none';
                    loadDestinationTypes(slot.fruitName);
                } else {
                    DOM.transferDestinationType.disabled = true;
                    DOM.transferDestinationType.innerHTML = '<option value="">-- 請選擇目標類型 --</option>';
                    DOM.transferTargetContainer.style.display = 'none';
                }
            };

            // 只有一個可選項目時自動選取
            if (DOM.storageSourceSlotSelect.options.length === 2) {
                DOM.storageSourceSlotSelect.value = DOM.storageSourceSlotSelect.options[1].value;
                DOM.storageSourceSlotSelect.onchange();
            }

        } else if (fruitName) {
            currentTransfer.sourceType = sourceType;
            currentTransfer.fruitName = fruitName;
            currentTransfer.sourceIndex = sourceIdentifier;

            let sourceMsg = () => '';
            if (sourceType === 'bank') {
                sourceMsg = () => `來源：英雄 BANK (鳥籠 ${sourceIdentifier + 1}) 的「${fruitName}」`;
            } else if (sourceType === 'storage') {
                const [charName, slotIndex] = sourceIdentifier;
                sourceMsg = () => `來源：倉庫角色「${characterText(charName)}」的果實 ${slotIndex + 1} (「${fruitName}」)`;
            }
            setNameMessage(DOM.transferSourceMessage, sourceMsg);
            DOM.transferDestinationType.disabled = false;
            loadDestinationTypes(fruitName);
        } else {
            return customAlert('無法啟動轉移介面：果實名稱缺失。');
        }

        toggleModal(DOM.fruitTransferModal, true);
    }

    // 從來源 (鳥籠 / 倉庫角色) 取出果實；來源已不是這顆果實時回傳 false
    function takeFruitFromSource(sourceType, sourceIndex, fruitName) {
        if (sourceType === 'bank') {
            if (state.bankAssignments[sourceIndex] !== fruitName) return false;
            state.bankAssignments[sourceIndex] = '';
            return true;
        }
        if (sourceType === 'storage') {
            const [charName, slotIndex] = sourceIndex;
            const assigned = state.storageAssignments[charName];
            if (!assigned || assigned[slotIndex] !== fruitName) return false;
            assigned[slotIndex] = '';
            return true;
        }
        return false;
    }

    function performTransfer() {
        if (editDisabled()) return;
        const targetType = DOM.transferDestinationType.value;
        const targetContainer = DOM.transferTargetSelect.value;
        const targetSlotIndex = transferTargetSlots.get(targetContainer);

        if (!targetType || !targetContainer || targetSlotIndex === undefined) return customAlert('請完整選擇目標類型和容器！');

        const { sourceType, fruitName, sourceIndex } = currentTransfer;

        // 1. 從來源移除
        if (!takeFruitFromSource(sourceType, sourceIndex, fruitName)) return customAlert('轉移失敗：來源果實狀態不正確或已被移除。');

        // 2. 放入目標
        let destinationText = '';
        if (targetType === 'main') {
            if (!state.fruitObtained[targetContainer]) state.fruitObtained[targetContainer] = [];
            state.fruitObtained[targetContainer][targetSlotIndex] = true;
            destinationText = `主力角色「${characterText(targetContainer)}」的果實 ${targetSlotIndex + 1}`;
        } else if (targetType === 'bank') {
            const bankIndex = parseInt(targetContainer, 10);
            state.bankAssignments[bankIndex] = fruitName;
            destinationText = `英雄 BANK (鳥籠 ${bankIndex + 1})`;
        } else if (targetType === 'storage') {
            const charName = targetContainer;
            if (!state.storageAssignments[charName]) state.storageAssignments[charName] = [];
            state.storageAssignments[charName][targetSlotIndex] = fruitName;
            destinationText = `倉庫角色「${characterText(charName)}」的果實 ${targetSlotIndex + 1}`;
        }

        toggleModal(DOM.fruitTransferModal, false);
        commit();
        customAlert(`成功將「${fruitName}」轉移至 ${destinationText}！`, '轉移成功');
    }

    // 持有某果實的所有庫存位置 (鳥籠在前，倉庫角色在後)
    function getFruitSources(fruitName) {
        const sources = [];
        state.bankAssignments.forEach((f, i) => {
            if (f === fruitName) sources.push({ type: 'bank', index: i, text: () => `英雄 BANK：鳥籠 ${i + 1}` });
        });
        state.storageCharacters.forEach((charName) => {
            (state.storageAssignments[charName] || []).forEach((f, i) => {
                if (f === fruitName) sources.push({ type: 'storage', index: [charName, i], text: () => `倉庫角色：${characterText(charName)} / 果實 ${i + 1}` });
            });
        });
        return sources;
    }

    // 從分配表直接搬入：選擇要從哪個鳥籠 / 倉庫角色拿這顆果實
    function initPullModal(charName, slotIndex) {
        const fruitName = (state.fruitAssignments[charName] || [])[slotIndex];
        const sources = fruitName ? getFruitSources(fruitName) : [];
        if (sources.length === 0) return customAlert(`目前鳥籠與倉庫中都沒有「${fruitName}」。`);

        currentPull = { charName, slotIndex, fruitName, sources };
        setNameMessage(DOM.pullFruitMessage, () => `把「${fruitName}」搬給「${characterText(charName)}」的果實 ${slotIndex + 1}，從哪裡拿？`);
        DOM.pullSourceSelect.innerHTML = '';
        sources.forEach((source, i) => addNameOption(DOM.pullSourceSelect, i, source.text));
        toggleModal(DOM.pullFruitModal, true);
    }

    function performPull() {
        if (editDisabled()) return;
        const { charName, slotIndex, fruitName, sources } = currentPull;
        const source = sources[parseInt(DOM.pullSourceSelect.value, 10)];
        if (!source) return customAlert('請選擇來源！');

        // 開啟視窗後資料可能已變動，搬入前再確認一次
        if ((state.fruitAssignments[charName] || [])[slotIndex] !== fruitName) return customAlert('搬入失敗：該欄位的分配已變更。');
        if (!takeFruitFromSource(source.type, source.index, fruitName)) return customAlert('搬入失敗：來源果實狀態不正確或已被移除。');

        if (!state.fruitObtained[charName]) state.fruitObtained[charName] = [];
        state.fruitObtained[charName][slotIndex] = true;

        toggleModal(DOM.pullFruitModal, false);
        commit();
    }


    // =====================================================
    // 8-1. 從抽卡統計匯入角色
    //   每筆抽卡紀錄的「獲得角色」拆成一隻一隻，每隻可以：新增到主力 / 新增到倉庫 /
    //   對應到已有角色 / 丟進垃圾桶 / 先不處理。處理結果記在 state.gachaImports，
    //   所以已處理的角色不會再出現在「待處理」。
    // =====================================================
    const gachaImport = {
        records: [], account: '', previousAccount: '', locked: false, otherAccounts: new Map(),
        tab: 'pending', pending: [], imported: [], trashed: [], checkedRids: new Set()
    };

    const charList = (type) => (type === 'storage' ? state.storageCharacters : state.characters);
    const linkKey = (t, n) => `${t}|${n}`;
    const numberedName = (base, k) => (k === 1 ? base : `${base}-${k}`);
    // 「虹夏-2(同族)」→「虹夏」(拿掉註記與編號)
    const baseNameOf = (name) => stripTag(name).replace(/-\d+$/, '');
    // 主力 + 倉庫中，拿掉註記後的名字 (編號與撞名都以這個判斷)
    const plainNamesInUse = () => new Set([...state.characters, ...state.storageCharacters].map(stripTag));

    // 「虹夏*3、麒麟兒*2」→ [{ name: '虹夏', count: 3 }, { name: '麒麟兒', count: 2 }]
    //   也支援「2新春」(數字在前) 與「杏子α、*2」(上一隻 ×2)；
    //   「3抽」「11顆」「無」和單獨的數字不是角色，會略過
    // GACHA_PARSE_BEGIN
    const GACHA_NOT_CHARACTER = /^(?:[\d?？]+\s*抽|\d+\s*顆|\d+|無)$/;
    const parseCount = (text) => Math.min(parseInt(text, 10), Number.MAX_SAFE_INTEGER);   // 數量照實讀，不截斷
    function parseGachaCharacters(notes) {
        const counts = new Map();
        let last = '';
        String(notes || '').split(/[,，、\s+]+/).forEach((part) => {
            const p = part.trim();
            if (!p) return;
            if (GACHA_NOT_CHARACTER.test(p)) {
                last = '';   // 「光屬8、9、*2」的 *2 是接在 9 後面，不套到光屬8
                return;
            }

            const bare = p.match(/^[*xX×](\d+)$/);   // 單獨的「*2」：上一隻角色 ×2
            if (bare) {
                if (last) counts.set(last, counts.get(last) + parseCount(bare[1]) - 1);
                return;
            }

            const m = p.match(/^(.+?)(?:[ *xX×]+(\d+)[隻體]?|(\d+)[隻體])?$/);
            if (!m) return;
            let name = m[1].trim();
            let count = parseCount(m[2] || m[3] || '1');
            // 數字在前：「2新春」= 新春 ×2 (「8號」這種一個字的不算)
            const lead = !m[2] && !m[3] && name.match(/^(\d+)(\D{2,}.*)$/);
            if (lead) {
                count = parseCount(lead[1]);
                name = lead[2].trim();
            }
            if (!name || count <= 0) return;
            counts.set(name, (counts.get(name) || 0) + count);
            last = name;
        });
        return [...counts].map(([name, count]) => ({ name, count }));
    }

    // 待匯入每隻角色一列：同一筆紀錄的同一隻一次最多列 99 列，其餘記在最後一列的 more，處理完這批再列
    const PENDING_BATCH = 99;
    function pendingBatch(left) {
        const rows = Math.min(Math.max(0, left), PENDING_BATCH);
        return { rows, more: Math.max(0, left) - rows };
    }
    // GACHA_PARSE_END

    // 登入時讀抽卡統計的雲端紀錄，未登入時讀這台電腦上的紀錄
    async function loadGachaRecords({ backup = false } = {}) {
        let list;
        let source;
        if (isCloudMode && currentUser && db) {
            const { doc, getDoc } = window.firebaseModules;
            const snap = await getDoc(doc(db, ...gachaRecordsPath(currentUser.uid)));
            list = snap.exists() ? snap.data().records : [];
            source = '抽卡統計的雲端紀錄（已登入）';
        } else {
            try {
                list = JSON.parse(localStorage.getItem(GACHA_LOCAL_KEY));
            } catch (e) {
                if (backup) throw e;
                list = [];
            }
            source = '這台電腦上的抽卡統計紀錄（未登入）';
        }
        if (backup && list != null && !Array.isArray(list)) throw new Error('抽卡紀錄格式無效');
        const allRecords = Array.isArray(list) ? list : [];
        const records = allRecords.filter((r) => r && typeof r === 'object'
            && r.id !== undefined && r.id !== null
            && typeof r.account === 'string' && r.account
            && !GACHA_SKIP_TAGS.includes(r.tag));
        return backup ? { records, source, allRecords } : { records, source };
    }

    const findGachaEntry = (rid, name) => state.gachaImports.find((e) => e.rid === rid && e.name === name);
    function ensureGachaEntry(rid, name) {
        let entry = findGachaEntry(rid, name);
        if (!entry) {
            entry = { rid, name, linked: [], trashed: 0 };
            state.gachaImports.push(entry);
        }
        return entry;
    }

    // 已對應過的果實分配角色 (同一個角色只能對應一隻抽到的角色)
    const getLinkedSet = () => new Set(state.gachaImports.flatMap((e) => e.linked.map((l) => linkKey(l.t, l.n))));

    // 依目前帳號整理出 待處理 / 已匯入 / 垃圾桶 三份清單 (由舊到新，第一隻抽到的拿原名)
    function buildGachaRows() {
        const records = gachaImport.records
            .filter((r) => r.account === gachaImport.account)
            .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || Number(a.id) - Number(b.id));
        const pending = [];
        const imported = [];
        const trashed = [];
        records.forEach((record) => {
            const rid = String(record.id);
            parseGachaCharacters(record.notes).forEach(({ name, count }) => {
                const entry = findGachaEntry(rid, name);
                const linked = entry ? entry.linked : [];
                const trashCount = entry ? entry.trashed : 0;
                linked.forEach((link) => imported.push({ record, rid, name, link }));
                for (let i = 0; i < trashCount; i++) trashed.push({ record, rid, name });
                const { rows, more } = pendingBatch(count - linked.length - trashCount);
                for (let i = 0; i < rows; i++) pending.push({ record, rid, name, action: 'skip', suggest: '', newName: '', rename: null, more: i === rows - 1 ? more : 0 });
            });
        });
        gachaImport.pending = pending;
        gachaImport.imported = imported;
        gachaImport.trashed = trashed;
        setDefaultGachaActions(null, false);   // 一開始全部「先不處理」，只顯示建議
    }

    // 預設動作：有同名 (或同名編號) 且還沒對應過的角色 → 對應到它；否則新增到主力
    //   onlyRids：只重設這些紀錄的列 (其他列目前選的對應不會被搶走)
    //   建議記在 row.suggest；apply 為 true 時才實際套用 (一開始全部是「先不處理」，只顯示建議)
    function setDefaultGachaActions(onlyRids = null, apply = true) {
        const linked = getLinkedSet();
        const claimed = new Set();
        gachaImport.pending.forEach((row) => {
            if (onlyRids && !onlyRids.has(row.rid) && row.action.startsWith('link:')) claimed.add(row.action.slice(5));
        });
        // 拿掉註記的名字 → 角色 (主力在前)，名稱有註記也算同名：「虹夏(同族)」= 「虹夏」
        const byPlain = new Map();
        let maxNumber = 99;
        ['main', 'storage'].forEach((t) => charList(t).forEach((name) => {
            const plain = stripTag(name);
            if (!byPlain.has(plain)) byPlain.set(plain, []);
            byPlain.get(plain).push(linkKey(t, name));
            const number = plain.match(/-(\d{1,4})$/);
            if (number) maxNumber = Math.max(maxNumber, Number(number[1]));
        }));
        const suggestFor = (row) => {
            for (let k = 1; k <= maxNumber; k++) {
                const key = (byPlain.get(numberedName(row.name, k)) || []).find((c) => !linked.has(c) && !claimed.has(c));
                if (key) {
                    claimed.add(key);
                    return `link:${key}`;
                }
            }
            return 'add:main';
        };
        gachaImport.pending.forEach((row) => {
            if (onlyRids && !onlyRids.has(row.rid)) return;
            row.suggest = suggestFor(row);
            if (apply) {
                row.action = row.suggest;
                row.rename = null;
            }
        });
        assignGachaNewNames();
    }

    // 「新增」的角色依序取名：虹夏、虹夏-2、虹夏-3…… (主力和倉庫的名字一起算)
    //   preview：選了「改抽卡統計的名字」時，同名的其他列先用改好的名字預覽
    function assignGachaNewNames(preview = true) {
        const used = plainNamesInUse();
        const renames = new Map();
        if (preview) {
            gachaImport.pending.forEach((row) => {
                if (row.rename === 'fruit' && !renames.has(row.name)) renames.set(row.name, baseNameOf(parseLinkAction(row.action).n));
            });
        }
        gachaImport.pending.forEach((row) => {
            row.newName = '';
            if (!row.action.startsWith('add:')) return;
            const base = renames.get(row.name) || row.name;
            let k = 1;
            while (used.has(numberedName(base, k))) k++;
            row.newName = numberedName(base, k);
            used.add(row.newName);
        });
    }

    // 活動標題：勾選「顯示日期」時在活動名稱前加上日期 (設定記在這台電腦)
    const readShowDate = () => { try { return store.get(GACHA_SHOW_DATE_KEY) === '1'; } catch (e) { return false; } };
    const gachaRecordLabel = (record) => {
        const event = String(record.event || '').trim();
        const date = record.date || '';
        if (!event) return date;
        return DOM.gachaShowDate.checked && date ? `${date} ${event}` : event;
    };

    function gachaActionResult(row) {
        if (row.action.startsWith('add:')) {
            const where = row.action === 'add:storage' ? '倉庫' : '主力';
            const exists = plainNamesInUse().has(row.name);
            const note = exists && row.newName !== row.name ? `（已有「${row.name}」）` : '';
            return `→ 新增到${where}「${row.newName}」${note}`;
        }
        if (row.action.startsWith('link:')) {
            const { t, n } = parseLinkAction(row.action);
            const base = `→ 對應到${t === 'storage' ? '倉庫' : ''}「${n}」`;
            if (row.rename === 'gacha') return `${base}，並改名為「${renamedTarget(n, row.name, t)}」`;
            if (row.rename === 'fruit') return `${base}，並把抽卡統計的「${row.name}」改成「${baseNameOf(n)}」`;
            return base;
        }
        if (row.action === 'trash') return '→ 移到垃圾桶';
        // 先不處理：顯示建議的動作 (勾選活動後按「套用建議」即可套用)
        if (row.action === 'skip' && row.suggest) {
            if (row.suggest.startsWith('link:')) return `建議：對應到「${parseLinkAction(row.suggest).n}」`;
            return '建議：新增到主力';
        }
        return '';
    }

    const parseLinkAction = (action) => {
        const [t, ...rest] = action.slice(5).split('|');
        return { t, n: rest.join('|') };
    };

    // 對應時兩邊名字不同 (不看編號)：要選用哪個名字
    const namesDiffer = (row) => row.action.startsWith('link:') && baseNameOf(parseLinkAction(row.action).n) !== row.name;

    // 果實分配的角色改用抽卡統計的名字：保留編號與註記 (羌廆-2(同族) → 羌瘣-2(同族))，撞名時接下一個編號
    function renamedTarget(target, gachaName) {
        const plain = stripTag(target);
        const suffix = plain.match(/-(\d+)$/);
        let k = suffix ? parseInt(suffix[1], 10) : 1;
        const others = new Set([...state.characters, ...state.storageCharacters].filter((n) => n !== target).map(stripTag));
        while (others.has(numberedName(gachaName, k))) k++;
        return numberedName(gachaName, k) + tagOf(target);
    }

    // 把「獲得角色」文字裡的某個角色名稱換掉，其他角色和寫法 (數量、分隔符號) 不動
    function replaceGachaName(notes, oldName, newName) {
        return String(notes).split(/([,，、\s+]+)/).map((part, i) => {
            if (i % 2 === 1 || !part || GACHA_NOT_CHARACTER.test(part)) return part;
            const m = part.match(/^(.+?)((?:[ *xX×]+\d+[隻體]?|\d+[隻體])?)$/);
            if (!m) return part;
            const lead = !m[2] && m[1].match(/^(\d+)(\D{2,}.*)$/);
            const prefix = lead ? lead[1] : '';
            const name = lead ? lead[2] : m[1];
            return name.trim() === oldName ? `${prefix}${newName}${m[2]}` : part;
        }).join('');
    }

    const gachaCloudRef = (uid = currentUser.uid) => {
        const { doc } = window.firebaseModules;
        return doc(db, ...gachaRecordsPath(uid));
    };

    // 改寫抽卡統計的雲端紀錄：所有帳號中寫成 oldName 的角色都改成 newName。
    // 用 transaction 讀最新資料再改，version + 1，抽卡統計下次存檔時會以三方合併接收這次修改。
    async function renameInGachaCloud(oldName, newName) {
        const { runTransaction } = window.firebaseModules;
        const ref = gachaCloudRef();
        return runTransaction(db, async (tx) => {
            const snap = await tx.get(ref);
            if (!snap.exists() || !Array.isArray(snap.data().records)) return 0;
            let changed = 0;
            const records = snap.data().records.map((r) => {
                if (!r || typeof r.notes !== 'string') return r;
                const notes = replaceGachaName(r.notes, oldName, newName);
                if (notes === r.notes) return r;
                changed++;
                return { ...r, notes };
            });
            if (changed > 0) tx.set(ref, { records, version: nextVersion(snap), lastUpdated: new Date() }, { merge: true });
            return changed;
        });
    }

    // 抽卡統計的名字改了之後，匯入狀態也跟著改 (同一筆紀錄已有新名字的狀態時合併)
    function renameGachaEntries(oldName, newName, rids = null) {
        state.gachaImports.slice().forEach((entry) => {
            if (entry.name !== oldName || (rids && !rids.has(entry.rid))) return;
            const existing = findGachaEntry(entry.rid, newName);
            if (existing && existing !== entry) {
                existing.linked.push(...entry.linked);
                existing.trashed += entry.trashed;
                state.gachaImports.splice(state.gachaImports.indexOf(entry), 1);
            } else {
                entry.name = newName;
            }
        });
    }

    // ---- 角色圖鑑的名稱修正 (Firestore shared/characters，管理員維護，所有人可讀) ----
    // 抽卡統計打開時會把紀錄裡寫錯的名稱改成正確名稱。這裡讀同一份修正：
    //   1. 讀到的抽卡紀錄先在記憶體裡套用修正 (抽卡統計還沒改到的紀錄也一樣)
    //   2. 匯入狀態 gachaImports 的名稱跟著改，已對應的角色不會被當成新角色再匯入一次
    // 名稱解析與修正由角色圖鑑的 pools.js (window.CharacterPools) 提供；沒載入時名稱修正跳過
    const CHARACTER_FIXES_DOC = ['shared', 'characters'];

    // 回傳 pools.js 的 fixes 物件 { renames, distinct }；讀不到或 pools.js 沒載入時回傳 null
    async function loadCharacterRenames() {
        if (!window.CharacterPools) {
            console.warn('[GACHA] 角色圖鑑 pools.js 沒載入，跳過名稱修正');
            return null;
        }
        try {
            if (!db) return null;
            const { doc, getDoc } = window.firebaseModules;
            const snap = await getDoc(doc(db, ...sharedCharactersPath()));
            return window.CharacterPools.readNameFixes(snap.exists() ? snap.data() : null);
        } catch (e) {
            console.warn('[GACHA] 讀不到角色名稱修正，照抽卡紀錄原樣匯入', e);
            return null;
        }
    }

    // 名稱 → 修正後的名稱 (可以連續修正；繞回自己時不改)，保留同名編號與註記，空白拿掉
    // fixCharacterName 在沒有修正時原樣回傳；這裡補上舊行為：沒有修正時 base 內的空白也拿掉
    // GACHA_FIXNAME_BEGIN
    function fixGachaName(fixes, name) {
        const pools = window.CharacterPools;
        const fixed = pools.fixCharacterName(fixes, name);
        if (fixed !== name) return fixed;
        const { base, suffix } = pools.splitCharacterName(name);
        if (!base || fixes.renames.has(base)) return name; // 有修正卻沒變＝繞回自己，原樣
        const plain = base.replace(/\s+/g, '');
        return plain === base ? name : plain + suffix;
    }
    // GACHA_FIXNAME_END

    function applyCharacterRenames(records, renames) {
        if (!renames || renames.renames.size === 0) return records;
        return records.map((r) => {
            if (typeof r.notes !== 'string') return r;
            const notes = String(r.notes).split(/([,，、\s+]+)/).map((part, i) => {
                if (i % 2 === 1 || !part || GACHA_NOT_CHARACTER.test(part)) return part;
                const m = part.match(/^(.+?)((?:[ *xX×]+\d+[隻體]?|\d+[隻體])?)$/);
                if (!m) return part;
                const lead = !m[2] && m[1].match(/^(\d+)(\D{2,}.*)$/);
                const prefix = lead ? lead[1] : '';
                const name = (lead ? lead[2] : m[1]).trim();
                const fixed = fixGachaName(renames, name);
                return fixed === name ? part : `${prefix}${fixed}${m[2]}`;
            }).join('');
            return notes === r.notes ? r : { ...r, notes };
        });
    }

    // 匯入狀態的名稱跟著修正 (同一筆紀錄已有新名稱的狀態時合併)，回傳改了幾種名稱
    function renameGachaEntriesByFixes(renames) {
        if (!renames || renames.renames.size === 0) return 0;
        const pairs = new Map();
        state.gachaImports.forEach((entry) => {
            const fixed = fixGachaName(renames, entry.name);
            if (fixed !== entry.name) pairs.set(entry.name, fixed);
        });
        pairs.forEach((to, from) => renameGachaEntries(from, to));
        return pairs.size;
    }

    // 對應時記下抽卡紀錄的日期 (排序用)；舊版對應的沒有日期、或抽卡統計改了日期時補上
    function backfillGachaLinkDates() {
        const dateByRid = new Map(gachaImport.records.map((r) => [String(r.id), r.date || '']));
        let changed = 0;
        state.gachaImports.forEach((entry) => {
            const date = dateByRid.get(entry.rid);
            if (!date) return;
            entry.linked.forEach((link) => {
                if (link.d !== date) {
                    link.d = date;
                    changed++;
                }
            });
        });
        return changed;
    }

    // 主力角色 → 對應的抽卡紀錄 { date, rid } (對應到多筆時取最新的)
    function getGachaDateMap() {
        if (ownedSlot.isOwned(state)) {
            const dates = ownedContext?.drawDates;
            return new Map([...ownedUnits.values()].flatMap(({ id, from }) =>
                dates?.get(from?.rid)?.date ? [[id, dates.get(from.rid)]] : []));
        }
        const map = new Map();
        state.gachaImports.forEach((entry) => entry.linked.forEach((link) => {
            if (link.t !== 'main' || !link.d) return;
            const prev = map.get(link.n);
            if (!prev || link.d > prev.date || (link.d === prev.date && Number(entry.rid) > Number(prev.rid))) {
                map.set(link.n, { date: link.d, rid: entry.rid });
            }
        }));
        return map;
    }

    // GACHA_GUESS_BEGIN
    // 直接在抽卡統計改了名字：同一筆紀錄中「已處理的名字不見了、又多了一個沒處理的名字」，
    // 而且剛好只有一對時，可能是改名，也可能是刪掉舊的、補另一隻，所以只列出來問使用者 (兩對以上猜不出對應，就不處理)
    function findRenameGuesses(records, imports) {
        const guesses = [];
        records.forEach((record) => {
            const rid = String(record.id);
            const names = parseGachaCharacters(record.notes).map((c) => c.name);
            const entries = imports.filter((e) => e.rid === rid);
            const orphans = entries.filter((e) => !names.includes(e.name) && (e.linked.length || e.trashed));
            const fresh = names.filter((n) => !entries.some((e) => e.name === n));
            if (orphans.length === 1 && fresh.length === 1) guesses.push({ record, rid, from: orphans[0].name, to: fresh[0] });
        });
        return guesses;
    }

    // 套用使用者的決定，回傳有沒有改到。重新找一次狀態，等待回答期間資料被換掉時不會寫錯
    //   'join'：匯入狀態接到新名字上
    //   'new'：不移動對應，替新名字留一筆空的狀態 (存檔格式不變)，之後就不算「沒處理過的名字」，不會再問同一組
    function applyRenameGuess(imports, { rid, from, to }, choice) {
        const orphan = imports.find((e) => e.rid === rid && e.name === from);
        if (!orphan || imports.some((e) => e.rid === rid && e.name === to)) return false;
        if (choice === 'join') orphan.name = to;
        else imports.push({ rid, name: to, linked: [], trashed: 0 });
        return true;
    }

    // 同樣的「舊名 → 新名」在多筆紀錄出現時合在一起問
    function groupRenameGuesses(guesses) {
        const groups = new Map();
        guesses.forEach((g) => {
            const key = JSON.stringify([g.from, g.to]);
            groups.set(key, [...(groups.get(key) || []), g]);
        });
        return [...groups.values()];
    }
    // GACHA_GUESS_END

    function askRenameGuess(group) {
        const { from, to } = group[0];
        const label = ({ record, rid }) => `「${gachaRecordLabel(record) || rid}」`;
        const where = group.length > 1 ? `${group.length} 筆抽卡紀錄（${group.slice(0, 3).map(label).join('、')}${group.length > 3 ? '…' : ''}）` : `抽卡紀錄${label(group[0])}`;
        const targets = [...new Set(group.flatMap((g) => (findGachaEntry(g.rid, from) || { linked: [] }).linked.map((l) => `「${l.n}」`)))];
        const before = targets.length ? `之前對應到果實分配的${targets.join('、')}` : '之前移到垃圾桶';
        const choices = [
            { value: 'join', label: `接回：「${to}」就是原本的「${from}」`, cls: 'btn-blue' },
            { value: 'new', label: `當成新角色：「${to}」是另一隻`, cls: 'btn-green' }
        ];
        if (group.length > 1) choices.push({ value: 'each', label: '逐筆決定', cls: 'btn-gray' });
        return customChoice(`${where}裡的「${from}」不見了，多了「${to}」。「${from}」${before}。要怎麼處理？（按 × 先不決定，下次再問）`, '抽卡紀錄改過名字？', choices);
    }

    // 逐組詢問；期間存檔或登入狀態變了就停手。回傳 { recovered, changed, stopped }
    async function resolveRenameGuesses() {
        const context = `${currentSlot}|${saveEpoch()}`;
        const queue = groupRenameGuesses(findRenameGuesses(gachaImport.records, state.gachaImports));
        const result = { recovered: 0, changed: 0, stopped: false };
        while (queue.length) {
            const group = queue.shift();
            const choice = await askRenameGuess(group);
            if (context !== `${currentSlot}|${saveEpoch()}`) return { ...result, stopped: true };
            if (choice === 'each') queue.unshift(...group.map((g) => [g]));
            if (choice !== 'join' && choice !== 'new') continue;
            const applied = group.filter((g) => applyRenameGuess(state.gachaImports, g, choice)).length;
            result.changed += applied;
            if (choice === 'join') result.recovered += applied;
            if (applied) commit({ history: false });
        }
        return result;
    }

    function gachaActionOptionsHtml(row, linked) {
        const opt = (value, text) => `<option value="${escapeHtml(value)}"${row.action === value ? ' selected' : ''}>${escapeHtml(text)}</option>`;
        // 可對應的角色：還沒被對應過的主力 / 倉庫角色，同名或名字相近的排前面
        const score = (n) => (baseNameOf(n) === row.name ? 0 : (n.includes(row.name) || row.name.includes(n) ? 1 : 2));
        const candidates = ['main', 'storage']
            .flatMap((t) => charList(t).map((n) => ({ t, n })))
            .filter(({ t, n }) => !linked.has(linkKey(t, n)))
            .sort((a, b) => score(a.n) - score(b.n));
        const linkOptions = candidates
            .map(({ t, n }) => opt(`link:${linkKey(t, n)}`, `🔗 ${n}${t === 'storage' ? '（倉庫）' : ''}`))
            .join('');
        return opt('add:main', '➕ 新增到主力')
            + opt('add:storage', '➕ 新增到倉庫')
            + opt('trash', '🗑️ 不需要')
            + opt('skip', '⏸ 先不處理')
            + (linkOptions ? `<optgroup label="對應到已有角色">${linkOptions}</optgroup>` : '');
    }

    // 依紀錄分組 (最新的紀錄在最上面)
    function groupGachaRows(rows) {
        const groups = [];
        const byRid = new Map();
        rows.forEach((row, index) => {
            if (!byRid.has(row.rid)) {
                const group = { record: row.record, items: [] };
                byRid.set(row.rid, group);
                groups.push(group);
            }
            byRid.get(row.rid).items.push({ row, index });
        });
        return groups.reverse();
    }

    function renderGachaImport() {
        $('giCountPending').textContent = gachaImport.pending.reduce((sum, row) => sum + 1 + row.more, 0);
        $('giCountImported').textContent = gachaImport.imported.length;
        $('giCountTrash').textContent = gachaImport.trashed.length;
        document.querySelectorAll('.gi-tab').forEach((btn) => btn.classList.toggle('active', btn.dataset.giTab === gachaImport.tab));
        DOM.confirmGachaImportBtn.style.display = gachaImport.tab === 'pending' && gachaImport.pending.length ? '' : 'none';

        const list = DOM.gachaImportList;
        const rows = gachaImport[gachaImport.tab];
        if (!gachaImport.account) {
            list.innerHTML = '<p class="gi-empty">沒有找到抽卡紀錄。</p>';
            return;
        }
        if (rows.length === 0) {
            const empty = { pending: '沒有待處理的角色，這個帳號的抽卡紀錄都處理過了。', imported: '還沒有匯入或對應過的角色。', trashed: '垃圾桶是空的。' };
            list.innerHTML = `<p class="gi-empty">${empty[gachaImport.tab]}</p>`;
            return;
        }

        const linked = getLinkedSet();
        const itemHtml = (row, index) => {
            const name = `<span class="gi-name">${nameHtml(row.name)}</span>`;
            if (gachaImport.tab === 'pending') {
                return `<div class="gi-row">${name}
                    <select class="gi-action" data-index="${index}">${gachaActionOptionsHtml(row, linked)}</select>
                    <span class="gi-result" data-result="${index}">${escapeHtml(gachaActionResult(row))}</span></div>`
                    + (row.more ? `<div class="gi-row"><span class="gi-result">另有 ${row.more} 隻同名角色，處理完上面這批後會繼續列出</span></div>` : '');
            }
            if (gachaImport.tab === 'imported') {
                return `<div class="gi-row">${name}<span class="gi-result">→ ${nameHtml(row.link.n)}${row.link.t === 'storage' ? '（倉庫）' : ''}</span>
                    <button class="btn btn-gray btn-small gi-unlink" data-index="${index}">取消對應</button></div>`;
            }
            return `<div class="gi-row">${name}<button class="btn btn-blue btn-small gi-restore" data-index="${index}">找回</button></div>`;
        };

        const bulk = gachaImport.tab === 'pending'
            ? `<div class="gi-bulk"><span class="gi-bulk-label">勾選的活動（${gachaImport.checkedRids.size}）：</span>
               <button class="btn btn-gray btn-small" id="giResetDefaults">套用建議</button>
               <button class="btn btn-gray btn-small" id="giSkipAll">先不處理</button>
               <button class="btn btn-gray btn-small" id="giUncheckAll">取消勾選</button></div>`
            : '';
        // 依月份收合 (最新的月份在上面)；只有展開的月份才產生內容
        const months = [];
        groupGachaRows(rows).forEach((group) => {
            const month = /^\d{4}-\d{2}/.test(group.record.date || '') ? group.record.date.slice(0, 7) : '日期不明';
            let entry = months.find((m) => m.month === month);
            if (!entry) {
                entry = { month, groups: [], count: 0 };
                months.push(entry);
            }
            entry.groups.push(group);
            entry.count += group.items.reduce((sum, { row }) => sum + 1 + (row.more || 0), 0);
        });
        const openKey = (month) => `${gachaImport.tab}|${month}`;
        // 每個分頁第一次顯示時，只展開最新的月份
        if (!gachaImport.openMonths) {
            gachaImport.openMonths = new Set();
            gachaImport.seenTabs = new Set();
        }
        if (!gachaImport.seenTabs.has(gachaImport.tab)) {
            gachaImport.seenTabs.add(gachaImport.tab);
            if (months.length) gachaImport.openMonths.add(openKey(months[0].month));
        }

        list.innerHTML = bulk + months.map(({ month, groups, count }) => {
            const open = gachaImport.openMonths.has(openKey(month));
            const body = open ? groups.map((group) => `
                <div class="gi-group">
                    ${gachaImport.tab === 'pending'
                        ? `<label class="gi-group-title"><input type="checkbox" class="gi-check" data-rid="${escapeHtml(group.record.id)}"${gachaImport.checkedRids.has(String(group.record.id)) ? ' checked' : ''}> ${escapeHtml(gachaRecordLabel(group.record))}</label>`
                        : `<div class="gi-group-title">${escapeHtml(gachaRecordLabel(group.record))}</div>`}
                    ${group.items.map(({ row, index }) => itemHtml(row, index)).join('')}
                </div>`).join('') : '';
            return `<div class="gi-month">
                <button class="gi-month-title" data-month="${escapeHtml(month)}">${open ? '▾' : '▸'} ${escapeHtml(month)}<span class="gi-month-count">${count} 隻</span></button>
                ${body}
            </div>`;
        }).join('');
    }

    // ---- 存檔綁定抽卡帳號 ----
    //   每個存檔的 state.gachaAccount 就是它綁定的抽卡帳號 (第一次匯入時綁定)；
    //   打開匯入視窗時直接使用綁定的帳號，要換帳號得按「更換帳號」。
    const slotLabelOf = (slot) => {
        const option = [...DOM.saveSlotSelect.options].find((o) => o.value === slot);
        return option ? option.text.replace(/^📁\s*/, '') : slot;
    };

    // 其他存檔綁定的抽卡帳號：帳號 → [存檔名稱]
    async function loadOtherSlotAccounts() {
        const result = new Map();
        const others = slotList.filter((id) => id !== currentSlot);
        const useCloud = isCloudMode && currentUser && db;
        await Promise.all(others.map(async (id) => {
            let account = '';
            try {
                if (useCloud) {
                    const { getDoc } = window.firebaseModules;
                    const snap = await getDoc(getCloudDocRef(currentUser.uid, id));
                    account = snap.exists() ? snap.data().gachaAccount : '';
                } else {
                    account = readJson(localKeyFor(id, 'gachaAccount'), '');
                }
            } catch (e) {
                console.warn('[GACHA] 讀取其他存檔的綁定帳號失敗', id, e);
            }
            if (typeof account === 'string' && account) {
                if (!result.has(account)) result.set(account, []);
                result.get(account).push(slotLabelOf(id));
            }
        }));
        return result;
    }

    function renderGachaAccounts() {
        const counts = new Map();
        gachaImport.records.forEach((r) => counts.set(r.account, (counts.get(r.account) || 0) + 1));
        const accounts = [...counts.keys()];
        const usedBy = gachaImport.otherAccounts;
        DOM.gachaAccountSelect.innerHTML = '';
        accounts.forEach((a) => {
            const others = usedBy.get(a);
            addOption(DOM.gachaAccountSelect, a, `${a} (${counts.get(a)} 筆)${others ? `（${others.join('、')} 使用中）` : ''}`);
        });

        const bound = state.gachaAccount;
        gachaImport.locked = !!bound && accounts.includes(bound);
        if (gachaImport.locked) {
            gachaImport.account = bound;
        } else {
            // 還沒綁定 (或綁定的帳號已不存在)：優先選其他存檔沒在用、紀錄最多的帳號
            const byCount = [...counts].sort((a, b) => b[1] - a[1]).map(([a]) => a);
            gachaImport.account = byCount.find((a) => !usedBy.has(a)) || byCount[0] || '';
        }
        DOM.gachaAccountSelect.value = gachaImport.account;
        gachaImport.previousAccount = gachaImport.account;
        updateGachaAccountLock(accounts.length > 0);

        const slotName = getSelectedSlotText(currentSlot).replace(/^📁\s*/, '');
        let note = `匯入到：📁 ${slotName}`;
        if (gachaImport.locked) note += `（綁定抽卡帳號「${bound}」）`;
        else if (bound) note += `（原本綁定的「${bound}」在抽卡紀錄中找不到，請重新選擇）`;
        else note += '（第一次匯入時會綁定目前選的抽卡帳號）';
        DOM.gachaImportTarget.textContent = note;
    }

    function updateGachaAccountLock(hasAccounts) {
        DOM.gachaAccountSelect.disabled = !hasAccounts || gachaImport.locked;
        DOM.gachaChangeAccountBtn.style.display = hasAccounts && gachaImport.locked ? '' : 'none';
    }

    function switchGachaAccount(account) {
        gachaImport.account = account;
        gachaImport.previousAccount = account;
        gachaImport.openMonths = null;   // 換帳號時只展開最新的月份
        gachaImport.checkedRids.clear();
        buildGachaRows();
        renderGachaImport();
    }

    async function openGachaImport() {
        const slotContext = editContext();
        gachaImport.tab = 'pending';
        DOM.gachaImportSource.textContent = '讀取抽卡紀錄中...';
        DOM.gachaImportList.innerHTML = '';
        DOM.confirmGachaImportBtn.style.display = 'none';
        toggleModal(DOM.gachaImportModal, true);
        try {
            const [{ records, source }, otherAccounts, renames] = await Promise.all([loadGachaRecords(), loadOtherSlotAccounts(), loadCharacterRenames()]);
            if (!stillEditing(slotContext) || ownedSlot.isOwned(state)) return;
            gachaImport.records = applyCharacterRenames(records, renames);
            gachaImport.otherAccounts = otherAccounts;
            const fixed = renameGachaEntriesByFixes(renames);
            const dated = backfillGachaLinkDates();
            if (fixed > 0 || dated > 0) commit({ history: false });
            const { recovered, stopped } = await resolveRenameGuesses();
            if (stopped) {
                DOM.gachaImportSource.textContent = '存檔或登入狀態變了，請關閉後重新開啟。';
                return;
            }
            DOM.gachaImportSource.textContent = `資料來源：${source}`
                + (recovered > 0 ? `（${recovered} 隻在抽卡統計改過名字的角色已接回）` : '');
        } catch (e) {
            console.error('[GACHA] 讀取抽卡紀錄失敗', e);
            DOM.gachaImportSource.textContent = '讀取抽卡紀錄失敗，請檢查網路後再試一次。';
            return;
        }
        renderGachaAccounts();
        gachaImport.openMonths = null;   // 打開時只展開最新的月份
        gachaImport.checkedRids.clear();
        buildGachaRows();
        renderGachaImport();
    }

    // 對應時選了「用果實分配的名字」：先改抽卡統計 (只在登入時改雲端；未登入時請使用者自己改)
    async function applyGachaRenames(rows) {
        const wanted = new Map();
        rows.filter((row) => row.rename === 'fruit').forEach((row) => {
            if (!wanted.has(row.name)) wanted.set(row.name, baseNameOf(parseLinkAction(row.action).n));
        });
        const renamed = new Map();
        const manual = [];
        const failed = [];
        const loggedIn = isCloudMode && currentUser && db;

        for (const [oldName, newName] of wanted) {
            if (!loggedIn) {
                manual.push(`「${oldName}」→「${newName}」`);
                continue;
            }
            const count = gachaImport.records.filter((r) => parseGachaCharacters(r.notes).some((c) => c.name === oldName)).length;
            const ok = await customConfirm(`抽卡統計有 ${count} 筆紀錄（所有帳號）寫成「${oldName}」，要全部改成「${newName}」嗎？\n（按取消的話，只對應、不改名字）`, '修改抽卡統計');
            if (!ok) continue;
            try {
                await renameInGachaCloud(oldName, newName);
                renamed.set(oldName, newName);
                gachaImport.records.forEach((r) => { r.notes = replaceGachaName(r.notes, oldName, newName); });
                renameGachaEntries(oldName, newName);
            } catch (e) {
                console.error('[GACHA] 修改抽卡統計失敗', e);
                failed.push(oldName);
            }
        }
        return { renamed, manual, failed };
    }

    async function performGachaImport() {
        if (ownedSlot.isOwned(state) || editDisabled()) return;
        const context = editContext();
        const rows = gachaImport.pending.filter((row) => row.action && row.action !== 'skip');
        if (rows.length === 0) return customAlert('沒有要處理的角色（都設為「先不處理」）。');

        // 同一個角色不能對應兩次
        const targets = rows.filter((row) => row.action.startsWith('link:')).map((row) => row.action.slice(5));
        const dup = targets.find((t, i) => targets.indexOf(t) !== i);
        if (dup) return customAlert(`「${dup.split('|').slice(1).join('|')}」被選了兩次對應，同一個角色只能對應一隻。`);

        DOM.confirmGachaImportBtn.disabled = true;
        let gachaResult;
        try {
            gachaResult = await applyGachaRenames(rows);
        } finally {
            DOM.confirmGachaImportBtn.disabled = false;
        }
        if (!stillEditing(context) || ownedSlot.isOwned(state)) return;

        // 抽卡統計改了名字：同名的其他列 (例如第二隻要新增的) 也改用新名字取名
        // 沒改成的 (按取消或失敗) 照原本的名字取名
        gachaImport.pending.forEach((row) => {
            if (gachaResult.renamed.has(row.name)) row.name = gachaResult.renamed.get(row.name);
        });
        assignGachaNewNames(false);

        const done = { add: 0, link: 0, trash: 0, renamed: [] };
        const applyRow = (row) => {
            const entry = ensureGachaEntry(row.rid, row.name);
            if (row.action.startsWith('add:')) {
                const t = row.action === 'add:storage' ? 'storage' : 'main';
                charList(t).push(row.newName);
                if (t === 'storage' && !state.storageAssignments[row.newName]) state.storageAssignments[row.newName] = Array(FRUITS_PER_CHAR).fill('');
                entry.linked.push({ n: row.newName, t, d: row.record.date || '' });
                done.add++;
            } else if (row.action.startsWith('link:')) {
                const { t, n } = parseLinkAction(row.action);
                let target = n;
                if (row.rename === 'gacha') {
                    // 果實分配的角色改用抽卡統計的名字
                    const newName = renamedTarget(n, row.name, t);
                    if (!renameCharacterData(n, newName, t)) {
                        done.renamed.push(`「${n}」→「${newName}」`);
                        target = newName;
                    }
                }
                entry.linked.push({ n: target, t, d: row.record.date || '' });
                done.link++;
            } else if (row.action === 'trash') {
                entry.trashed++;
                done.trash++;
            }
        };
        // 先處理不改名的，改名的最後做 (改名時才看得到新增的名字，避免撞名)
        rows.filter((row) => row.rename !== 'gacha').forEach(applyRow);
        rows.filter((row) => row.rename === 'gacha').forEach(applyRow);

        state.gachaAccount = gachaImport.account;   // 匯入後這個存檔就綁定這個抽卡帳號
        commit();
        renderGachaAccounts();
        buildGachaRows();
        renderGachaImport();

        const lines = [`已新增 ${done.add} 位、對應 ${done.link} 位、移到垃圾桶 ${done.trash} 位。`];
        if (done.renamed.length) lines.push(`果實分配已改名：${done.renamed.join('、')}`);
        if (gachaResult.renamed.size) lines.push(`抽卡統計已改名：${[...gachaResult.renamed].map(([a, b]) => `「${a}」→「${b}」`).join('、')}`);
        if (gachaResult.manual.length) lines.push(`目前沒有登入，抽卡統計沒有改名，請到抽卡統計手動修改：${gachaResult.manual.join('、')}`);
        if (gachaResult.failed.length) lines.push(`抽卡統計改名失敗（請檢查網路後再試一次）：${gachaResult.failed.map((n) => `「${n}」`).join('、')}`);
        customAlert(lines.join('\n'), '匯入完成');
    }

    function bindGachaImportEvents() {
        DOM.gachaImportBtn.onclick = () => {
            if (!editDisabled()) (ownedSlot.isOwned(state) ? openOwnedJoin : openGachaImport)();
        };
        DOM.confirmGachaImportBtn.onclick = performGachaImport;

        DOM.gachaShowDate.checked = readShowDate();
        DOM.gachaShowDate.onchange = () => {
            try { store.set(GACHA_SHOW_DATE_KEY, DOM.gachaShowDate.checked ? '1' : '0'); } catch (e) { /* 無法保存設定時只影響這次 */ }
            renderGachaImport();
        };

        DOM.gachaAccountSelect.onchange = async () => {
            const account = DOM.gachaAccountSelect.value;
            // 選到其他存檔在用的帳號：提醒會匯入到目前的存檔
            const others = (gachaImport.otherAccounts.get(account) || []).map((n) => `「${n}」`);
            if (!others.length) return switchGachaAccount(account);

            const slotName = getSelectedSlotText(currentSlot).replace(/^📁\s*/, '');
            const ok = await customConfirm(
                `「${account}」是${others.join('、')}在用的抽卡帳號，匯入的角色會存到目前的「${slotName}」，不會存到${others.join('、')}。確定要用這個帳號嗎？`,
                '這個帳號在其他存檔使用中'
            );
            if (!ok) {
                DOM.gachaAccountSelect.value = gachaImport.previousAccount;
                return;
            }
            switchGachaAccount(account);
        };

        DOM.gachaChangeAccountBtn.onclick = async () => {
            const slotName = getSelectedSlotText(currentSlot).replace(/^📁\s*/, '');
            const ok = await customConfirm(
                `「${slotName}」目前綁定抽卡帳號「${state.gachaAccount}」。要更換嗎？\n（已經匯入的角色不會被移除；換成新帳號並匯入後，就會綁定新帳號）`,
                '更換抽卡帳號'
            );
            if (!ok) return;
            gachaImport.locked = false;
            updateGachaAccountLock(true);
            DOM.gachaImportTarget.textContent = `匯入到：📁 ${slotName}（更換帳號中：選好新帳號並匯入後，就會改綁定新帳號）`;
            DOM.gachaAccountSelect.focus();
        };

        document.querySelectorAll('.gi-tab').forEach((btn) => {
            btn.onclick = () => {
                gachaImport.tab = btn.dataset.giTab;
                renderGachaImport();
            };
        });

        // 改動作時只更新結果文字 (新增的編號會跟著其他列的選擇變動)
        DOM.gachaImportList.onchange = async (e) => {
            if (e.target.classList.contains('gi-check')) {
                const rid = e.target.dataset.rid;
                if (e.target.checked) gachaImport.checkedRids.add(rid);
                else gachaImport.checkedRids.delete(rid);
                const label = DOM.gachaImportList.querySelector('.gi-bulk-label');
                if (label) label.textContent = `勾選的活動（${gachaImport.checkedRids.size}）：`;
                return;
            }
            if (!e.target.classList.contains('gi-action')) return;
            const row = gachaImport.pending[Number(e.target.dataset.index)];
            const previous = row.action;
            const previousRename = row.rename;
            row.action = e.target.value;
            row.rename = null;

            // 對應到名字不同的角色：選用哪個名字 (按 × 則取消這次選擇)
            if (namesDiffer(row)) {
                const { n } = parseLinkAction(row.action);
                const fruitBase = baseNameOf(n);
                const choice = await customChoice(
                    `抽卡統計寫的是「${row.name}」，果實分配是「${n}」。要統一成哪個名字？`,
                    '選擇名字',
                    [
                        { value: 'gacha', label: `用「${row.name}」（改果實分配）`, cls: 'btn-blue' },
                        { value: 'fruit', label: `用「${fruitBase}」（改抽卡統計）`, cls: 'btn-blue' },
                        { value: 'none', label: '兩邊都不改', cls: 'btn-gray' }
                    ]
                );
                if (choice === null) {
                    row.action = previous;
                    row.rename = previousRename;
                    e.target.value = previous;
                } else {
                    row.rename = choice === 'none' ? null : choice;
                }
            }
            assignGachaNewNames();
            gachaImport.pending.forEach((row, i) => {
                const el = DOM.gachaImportList.querySelector(`[data-result="${i}"]`);
                if (el) el.textContent = gachaActionResult(row);
            });
        };

        DOM.gachaImportList.onclick = (e) => {
            const target = e.target;
            const monthBtn = target.closest('.gi-month-title');
            if (monthBtn) {
                const key = `${gachaImport.tab}|${monthBtn.dataset.month}`;
                if (gachaImport.openMonths.has(key)) gachaImport.openMonths.delete(key);
                else gachaImport.openMonths.add(key);
                return renderGachaImport();
            }
            if (['giResetDefaults', 'giSkipAll'].includes(target.id) && gachaImport.checkedRids.size === 0) {
                return customAlert('請先在活動名稱旁打勾，再選擇要套用的動作。');
            }
            if (target.id === 'giResetDefaults') {
                setDefaultGachaActions(gachaImport.checkedRids);
                return renderGachaImport();
            }
            if (target.id === 'giSkipAll') {
                gachaImport.pending.forEach((row) => {
                    if (!gachaImport.checkedRids.has(row.rid)) return;
                    row.action = 'skip';
                    row.rename = null;
                });
                assignGachaNewNames();
                return renderGachaImport();
            }
            if (target.id === 'giUncheckAll') {
                gachaImport.checkedRids.clear();
                return renderGachaImport();
            }
            const index = Number(target.dataset.index);
            if (target.classList.contains('gi-unlink')) {
                // 只解除對應，果實分配裡的角色不會被刪除
                const { rid, name, link } = gachaImport.imported[index];
                const entry = findGachaEntry(rid, name);
                if (entry) entry.linked = entry.linked.filter((l) => l !== link);
            } else if (target.classList.contains('gi-restore')) {
                const { rid, name } = gachaImport.trashed[index];
                const entry = findGachaEntry(rid, name);
                if (entry && entry.trashed > 0) entry.trashed--;
            } else {
                return;
            }
            commit();
            buildGachaRows();
            renderGachaImport();
        };
    }

    // 改名時，對應到這個角色的抽卡紀錄也跟著改
    function renameGachaLinks(oldName, newName, type) {
        state.gachaImports.forEach((entry) => entry.linked.forEach((l) => {
            if (l.t === type && l.n === oldName) l.n = newName;
        }));
    }

    // 讀入的匯入狀態格式不對時丟掉該筆，避免畫面出錯
    function sanitizeGachaImports(list) {
        if (!Array.isArray(list)) return [];
        return list
            .filter((e) => e && typeof e.rid === 'string' && typeof e.name === 'string')
            .map((e) => ({
                rid: e.rid,
                name: e.name,
                linked: Array.isArray(e.linked)
                    ? e.linked.filter((l) => l && typeof l.n === 'string' && (l.t === 'main' || l.t === 'storage')).map((l) => ({ n: l.n, t: l.t, d: typeof l.d === 'string' ? l.d : '' }))
                    : [],
                trashed: Number.isInteger(e.trashed) && e.trashed > 0 ? e.trashed : 0
            }));
    }


    // =====================================================
    // 9. 渲染
    // =====================================================
    function updateTitle() {
        const name = state.recordName ? `${state.recordName}的果實分配` : '果實分配';
        if (DOM.mainTitle) DOM.mainTitle.textContent = name;

        const cache = getSlotNameCache();
        if (state.recordName && state.recordName.trim() !== '') cache[currentSlot] = state.recordName;
        else delete cache[currentSlot];
        setSlotNameCache(cache);
        renderSlotOptions();
    }

    function renderAll() {
        syncOwnedNames();
        updateTitle();
        renderCharacters();
        renderOverviewCards();
        renderBankSelectors();
        renderStorageTable();
        renderTable();
        updatePresetCharacterSelect();
        updateFourthCounts();

        if (DOM.storageCharCount) DOM.storageCharCount.textContent = state.storageCharacters.length;
        if (DOM.uncompletedCharCount) DOM.uncompletedCharCount.textContent = getUncompletedCharacterCount();
        if (DOM.mobileAssignCount) DOM.mobileAssignCount.textContent = getUncompletedCharacterCount();
        settleHistoryBase();
        renderOwnedControls();
    }

    function createOverviewItem(fruitName, usageData, totalStock) {
        const item = document.createElement('div');
        item.className = 'inventory-item';

        const totalAssigned = usageData?.total || 0;
        const obtainedCount = usageData?.obtained || 0;
        const needed = totalAssigned - obtainedCount;
        const diff = totalStock - needed;

        let diffText = '';
        let diffClass = '';

        if (diff === 0) {
            diffText = '剛好';
            diffClass = 'diff-ok';
        } else if (diff > 0) {
            diffText = `多 ${diff}`;
            diffClass = 'diff-more';
        } else {
            diffText = `缺 ${Math.abs(diff)}`;
            diffClass = 'diff-less';
        }

        item.innerHTML = `
            <strong style="margin-bottom: 5px; text-align: center;">${escapeHtml(fruitName)}</strong>
            <div class="status-indicator ${diffClass}">
                ${diffClass === 'diff-less' ? '⚠️' : diffClass === 'diff-more' ? '📦' : '✓'} ${diffText}
            </div>
            <div class="overview-footer">
                <span style="font-weight: bold;">分配: ${totalAssigned}</span>
                <span>已獲得: ${obtainedCount}</span>
                <span style="font-weight: bold;">庫存: ${totalStock}</span>
            </div>
        `;
        return item;
    }

    function renderOverviewCards() {
        DOM.attackFruitsOverview.innerHTML = '';
        DOM.otherFruitsOverview.innerHTML = '';
        const usageData = getFruitUsageData();
        const stockData = getTotalStockCounts();

        const appendFruits = (categories, container) => {
            const fragment = document.createDocumentFragment();
            categories.forEach((category) => {
                (state.fruitCategories[category] || []).forEach((f) => {
                    const totalStock = stockData[f] || 0;
                    if ((usageData[f]?.total || 0) > 0 || totalStock > 0) {
                        fragment.appendChild(createOverviewItem(f, usageData[f], totalStock));
                    }
                });
            });
            container.appendChild(fragment);
        };

        appendFruits(ATTACK_CATEGORIES, DOM.attackFruitsOverview);
        appendFruits([OTHER_CATEGORY], DOM.otherFruitsOverview);
    }

    // 果實 4 平常收起來：勾選後兩張表一起顯示 (設定記在這台裝置)
    function applyShowFourth(show) {
        document.body.classList.toggle('hide-fruit4', !show);
        DOM.showFourthMain.checked = show;
        DOM.showFourthStorage.checked = show;
    }

    // 勾選旁標出有填果實 4 的角色數，收起來時也不會漏看
    function updateFourthCounts() {
        const label = (names, assignments) => {
            const count = names.filter((name) => (assignments[name] || [])[FRUITS_PER_CHAR - 1]).length;
            return count ? `（${count} 隻有填）` : '';
        };
        DOM.fourthCountMain.textContent = label(state.characters, state.fruitAssignments);
        DOM.fourthCountStorage.textContent = label(state.storageCharacters, state.storageAssignments);
    }

    function renderBankSelectors() {
        DOM.bankFruitSelectors.innerHTML = '';
        const optionsHtml = '<option value="">(空)</option>' + getFruitOptionsHtml();
        const fragment = document.createDocumentFragment();

        for (let i = 0; i < BANK_SLOTS; i++) {
            const container = document.createElement('div');
            container.className = 'inventory-item bank-slot';
            const select = document.createElement('select');
            select.innerHTML = optionsHtml;
            select.value = state.bankAssignments[i] || '';
            const fruitName = state.bankAssignments[i];
            select.onchange = () => {
                state.bankAssignments[i] = select.value;
                commit();
            };
            container.innerHTML = `<strong>鳥籠 ${i + 1}</strong>`;
            container.appendChild(select);

            if (fruitName) {
                const neededSlots = getNeededCharacterSlots(fruitName);
                const hasDestination = getAvailableDestinationSlots(fruitName);
                if (neededSlots.length > 0 || hasDestination.bank.length > 0 || hasDestination.storage.length > 0) {
                    const transferBtn = document.createElement('button');
                    transferBtn.className = 'btn btn-green';
                    transferBtn.style.cssText = 'font-size: 12px; padding: 4px 8px; margin-top: 5px; width: 100%;';
                    transferBtn.textContent = '⚡ 轉移果實';
                    transferBtn.onclick = () => initTransferModal(fruitName, 'bank', i);
                    container.appendChild(transferBtn);
                } else {
                    const placeholder = document.createElement('div');
                    placeholder.textContent = '✓ 無需轉移或無空位';
                    placeholder.style.cssText = 'font-size: 12px; color: var(--ms-success); margin-top: 5px;';
                    container.appendChild(placeholder);
                }
            }
            fragment.appendChild(container);
        }
        DOM.bankFruitSelectors.appendChild(fragment);
    }

    function renderCharacters(searchTerm = '') {
        DOM.characterListUl.innerHTML = '';
        DOM.characterCount.textContent = state.characters.length;
        const filtered = searchTerm
            ? state.characters.filter((n) => matchesCharacter(n, searchTerm))
            : state.characters;

        if (filtered.length === 0) {
            DOM.characterListUl.innerHTML = '<li style="text-align:center; color:var(--ms-text-faint); padding:10px;">無符合角色</li>';
            return;
        }

        const fragment = document.createDocumentFragment();
        filtered.forEach((name) => {
            const li = document.createElement('li');
            li.className = 'character-list-item';
            const span = document.createElement('span');
            setNameCell(span, name);

            const actionDiv = document.createElement('div');
            actionDiv.className = 'character-actions';

            const renameBtn = document.createElement('button');
            renameBtn.className = 'btn btn-edit';
            renameBtn.style.cssText = 'padding: 2px 8px; font-size: 12px;';
            renameBtn.textContent = '✏️';
            renameBtn.title = '重新命名';
            renameBtn.disabled = editDisabled();
            renameBtn.onclick = () => renameCharacter(name, 'main');

            const delBtn = document.createElement('button');
            delBtn.className = 'btn btn-red';
            delBtn.style.cssText = 'padding: 2px 8px; font-size: 12px;';
            delBtn.textContent = '🗑️';
            delBtn.title = '刪除角色';
            delBtn.disabled = editDisabled();
            delBtn.onclick = async () => {
                if (await confirmEdit(`確定刪除「${characterLabel(name)}」？`)) {
                    removeCharacter(name, 'main');
                    commit();
                    renderCharacters(DOM.modalCharacterSearch.value);
                }
            };

            actionDiv.appendChild(renameBtn);
            actionDiv.appendChild(delBtn);
            li.appendChild(span);
            li.appendChild(actionDiv);
            fragment.appendChild(li);
        });
        DOM.characterListUl.appendChild(fragment);
    }

    function renderStorageTable() {
        DOM.storageTableBody.innerHTML = '';
        const term = DOM.searchStorageChar.value.trim().toLowerCase();
        let targets = state.storageCharacters;
        if (term) {
            targets = targets.filter((name) => {
                if (matchesCharacter(name, term)) return true;
                const assigned = state.storageAssignments[name] || [];
                return assigned.some((f) => f && f.toLowerCase().includes(term));
            });
        }
        if (targets.length === 0) {
            DOM.storageTableBody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding: 15px;">無符合倉庫資料</td></tr>';
            return;
        }

        const optionsHtml = '<option value="">(空)</option>' + getFruitOptionsHtml();
        const fragment = document.createDocumentFragment();

        targets.forEach((name) => {
            if (!ownedSlot.isOwned(state) && (!state.storageAssignments[name] || state.storageAssignments[name].length !== FRUITS_PER_CHAR)) {
                state.storageAssignments[name] = (state.storageAssignments[name] || [])
                    .concat(Array(FRUITS_PER_CHAR).fill('')).slice(0, FRUITS_PER_CHAR);
            }
            const assigned = state.storageAssignments[name] || [];
            const row = document.createElement('tr');
            const nameCell = document.createElement('td');
            setNameCell(nameCell, name);
            row.appendChild(nameCell);

            let hasAnyFruit = false;
            for (let i = 0; i < FRUITS_PER_CHAR; i++) {
                const cell = document.createElement('td');
                cell.setAttribute('data-label', `果實 ${i + 1}`);
                const wrapper = document.createElement('div');
                wrapper.style.display = 'flex';
                wrapper.style.alignItems = 'center';
                wrapper.style.gap = '5px';
                const select = document.createElement('select');
                select.innerHTML = optionsHtml;
                select.value = assigned[i] || '';
                select.style.width = '100%';
                select.disabled = editDisabled();
                select.onchange = () => {
                    if (editDisabled()) return;
                    if (!state.storageAssignments[name]) state.storageAssignments[name] = Array(FRUITS_PER_CHAR).fill('');
                    state.storageAssignments[name][i] = select.value;
                    commit();
                };
                wrapper.appendChild(select);
                if (assigned[i]) hasAnyFruit = true;
                cell.appendChild(wrapper);
                row.appendChild(cell);
            }

            const actionCell = document.createElement('td');
            actionCell.style.display = 'flex';
            actionCell.style.gap = '5px';
            actionCell.style.alignItems = 'center';
            actionCell.style.justifyContent = 'space-between';

            const btnGroup = document.createElement('div');
            btnGroup.style.display = 'flex';
            btnGroup.style.gap = '5px';

            const renameBtn = document.createElement('button');
            renameBtn.className = 'btn btn-edit';
            renameBtn.textContent = '✏️';
            renameBtn.style.padding = '8px 10px';
            renameBtn.title = '重新命名';
            renameBtn.disabled = editDisabled();
            renameBtn.onclick = () => renameCharacter(name, 'storage');

            const delBtn = document.createElement('button');
            delBtn.className = 'btn btn-red';
            delBtn.textContent = '🗑️';
            delBtn.style.padding = '8px 10px';
            delBtn.title = '刪除角色';
            delBtn.disabled = editDisabled();
            delBtn.onclick = async () => {
                if (await confirmEdit(`確定刪除倉庫角色「${characterLabel(name)}」？`)) {
                    removeCharacter(name, 'storage');
                    commit();
                }
            };

            btnGroup.appendChild(renameBtn);
            btnGroup.appendChild(delBtn);
            actionCell.appendChild(btnGroup);

            if (hasAnyFruit) {
                const transferBtn = document.createElement('button');
                transferBtn.className = 'btn btn-blue';
                transferBtn.textContent = '⚡';
                transferBtn.title = '移出果實';
                transferBtn.disabled = editDisabled();
                transferBtn.style.padding = '8px 10px';
                transferBtn.onclick = () => initTransferModal(null, 'storage', name);
                actionCell.appendChild(transferBtn);
            }
            row.appendChild(actionCell);
            fragment.appendChild(row);
        });
        DOM.storageTableBody.appendChild(fragment);
    }

    function renderTable() {
        DOM.fruitTableBody.innerHTML = '';
        const searchTerm = DOM.searchInput.value.trim().toLowerCase();
        const shouldFilter = DOM.filterModeCheckbox.checked;
        const shouldHideCompleted = DOM.hideCompletedCheckbox.checked;
        const sortMode = DOM.sortCharacterBy.value;

        // 複製一份再處理，避免排序時改動到 state.characters 的原始順序
        let targetChars = [...state.characters];
        if (shouldHideCompleted) targetChars = targetChars.filter((charName) => !isCharacterCompleted(charName));
        if (shouldFilter && searchTerm) {
            targetChars = targetChars.filter((name) => {
                if (matchesCharacter(name, searchTerm)) return true;
                const assigned = state.fruitAssignments[name] || [];
                return assigned.some((fruit) => fruit && fruit.toLowerCase().includes(searchTerm));
            });
        }
        if (sortMode === 'unassigned_asc') {
            targetChars.sort((a, b) => getUnassignedFruitCount(a) - getUnassignedFruitCount(b));
        } else if (sortMode === 'unassigned_desc') {
            targetChars.sort((a, b) => getUnassignedFruitCount(b) - getUnassignedFruitCount(a));
        } else if (sortMode === 'gacha_date_desc') {
            // 依對應的抽卡活動日期，新的在上面；同一天依紀錄順序；沒對應的放最下面 (保持加入順序)
            const dates = getGachaDateMap();
            const order = new Map(state.characters.map((n, i) => [n, i]));
            targetChars.sort((a, b) => {
                const da = dates.get(a);
                const db = dates.get(b);
                if (da && db) {
                    if (da.date !== db.date) return da.date < db.date ? 1 : -1;
                    if (da.rid !== db.rid) return Number(db.rid) - Number(da.rid);
                } else if (da || db) {
                    return da ? -1 : 1;
                }
                return order.get(a) - order.get(b);
            });
        }

        if (targetChars.length === 0) {
            DOM.fruitTableBody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 15px;">無符合資料</td></tr>';
            return;
        }

        const fragment = document.createDocumentFragment();
        const optionsHtml = '<option value="">未選擇</option>' + getFruitOptionsHtml();
        const stockCounts = getTotalStockCounts();
        const usageData = getFruitUsageData();

        targetChars.forEach((name) => {
            const assigned = state.fruitAssignments[name] || [];
            if (!ownedSlot.isOwned(state) && !state.fruitObtained[name]) state.fruitObtained[name] = [];
            const row = document.createElement('tr');
            if (isCharacterCompleted(name)) row.classList.add('row-completed');

            const nameCell = document.createElement('td');
            setNameCell(nameCell, name);
            nameCell.setAttribute('data-label', '角色');
            row.appendChild(nameCell);

            for (let i = 0; i < FRUITS_PER_CHAR; i++) {
                const cell = document.createElement('td');
                cell.setAttribute('data-label', `果實 ${i + 1}`);
                const wrapper = document.createElement('div');
                wrapper.className = 'select-wrapper';

                const select = document.createElement('select');
                select.innerHTML = optionsHtml;
                if (assigned[i]) select.value = assigned[i];

                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                select.disabled = checkbox.disabled = editDisabled();
                checkbox.checked = !!(state.fruitObtained[name] && state.fruitObtained[name][i]);
                checkbox.style.display = assigned[i] ? 'inline-block' : 'none';

                select.onchange = () => {
                    if (editDisabled()) return;
                    if (!state.fruitAssignments[name]) state.fruitAssignments[name] = [];
                    state.fruitAssignments[name][i] = select.value;
                    if (!select.value && state.fruitObtained[name]) state.fruitObtained[name][i] = false;
                    // 依改完的分配加上、換掉或拿掉註記
                    const tag = expectedCharacterTag(name);
                    if (ownedSlot.isOwned(state)) {
                        commit();
                        if (tag !== null && ownedUnits.has(name)) editOwnedTags([{ name, tag }]);
                        return;
                    }
                    const { notice } = tag !== null ? tagCharacter(name, tag) : { notice: '' };
                    commit();
                    if (notice) customAlert(notice);
                };
                checkbox.onchange = () => {
                    if (editDisabled()) return;
                    if (!state.fruitObtained[name]) state.fruitObtained[name] = [];
                    state.fruitObtained[name][i] = checkbox.checked;
                    commit();
                };

                wrapper.appendChild(select);

                // 已分配、未獲得，且庫存有這顆果實：可直接從鳥籠 / 倉庫搬入
                if (assigned[i] && !checkbox.checked && stockCounts[assigned[i]] > 0) {
                    const pullBtn = document.createElement('button');
                    pullBtn.type = 'button';
                    pullBtn.className = 'btn btn-blue btn-pull';
                    pullBtn.textContent = '📥';
                    pullBtn.disabled = editDisabled();
                    // 尚需 = 所有主力角色分配到此果實但未獲得的數量，讓使用者知道庫存夠不夠分
                    const usage = usageData[assigned[i]];
                    const stillNeeded = usage ? usage.total - usage.obtained : 0;
                    pullBtn.title = `從鳥籠 / 倉庫搬入「${assigned[i]}」(庫存 ${stockCounts[assigned[i]]} / 尚需 ${stillNeeded})`;
                    pullBtn.onclick = () => initPullModal(name, i);
                    wrapper.appendChild(pullBtn);
                }

                wrapper.appendChild(checkbox);
                cell.appendChild(wrapper);
                row.appendChild(cell);
            }
            fragment.appendChild(row);
        });
        DOM.fruitTableBody.appendChild(fragment);
    }

    function updatePresetCharacterSelect() {
        const filtered = getFilteredCharacters();
        const term = DOM.searchInput.value.trim().toLowerCase();
        const currentVal = DOM.presetCharacterSelect.value;
        DOM.presetCharacterSelect.innerHTML = '<option value="">選擇角色</option>';
        const searchFiltered = term ? filtered.filter((n) => matchesCharacter(n, term)) : filtered;
        searchFiltered.forEach((n) => addNameOption(DOM.presetCharacterSelect, n, () => characterText(n)));
        if (searchFiltered.includes(currentVal)) DOM.presetCharacterSelect.value = currentVal;
        else if (searchFiltered.length === 1) DOM.presetCharacterSelect.value = searchFiltered[0];
    }

    // 角色改名 (清單 + 分配 / 已獲得 / 倉庫果實 + 抽卡對應)；名稱已存在時回傳錯誤訊息
    function renameCharacterData(oldName, newName, type) {
        const renameKey = (obj) => {
            if (obj[oldName]) {
                obj[newName] = obj[oldName];
                delete obj[oldName];
            }
        };

        if (type === 'main') {
            if (state.characters.includes(newName)) return '此角色名稱已存在！';
            const idx = state.characters.indexOf(oldName);
            if (idx !== -1) state.characters[idx] = newName;
            renameKey(state.fruitAssignments);
            renameKey(state.fruitObtained);
        } else if (type === 'storage') {
            if (state.storageCharacters.includes(newName)) return '此倉庫角色名稱已存在！';
            const idx = state.storageCharacters.indexOf(oldName);
            if (idx !== -1) state.storageCharacters[idx] = newName;
            renameKey(state.storageAssignments);
        }
        renameGachaLinks(oldName, newName, type);
        return '';
    }

    // 主力角色名稱加上 (或換成) 註記；tag 為空字串時拿掉註記。撞名時不改名，回傳提示
    function tagCharacter(name, tag) {
        const tagged = tag ? `${stripTag(name)}(${tag})` : stripTag(name);
        if (tagged === name) return { name, notice: '' };
        const error = renameCharacterData(name, tagged, 'main');
        if (!error) return { name: tagged, notice: '' };
        return { name, notice: tag ? `已有「${tagged}」，「${name}」沒有加上註記。` : `已有「${tagged}」，「${name}」的註記沒有拿掉。` };
    }

    // 依目前分配應該要有的註記 (null 代表判斷不出來，維持原樣)
    //   符合一種 → 該註記；都不符合 → 不要註記 ('')；符合兩種以上 → 目前的註記在其中就保留，否則維持原樣
    function expectedCharacterTag(name) {
        const matches = matchCharacterTags(name);
        if (matches.length === 1) return matches[0];
        if (matches.length === 0) return '';
        const current = ownedSlot.isOwned(state) ? ownedUnits.get(name)?.tags.find((tag) => matches.includes(tag))
            : tagOf(name).replace(/[\s(（)）]/g, '');
        return matches.includes(current) ? current : null;
    }

    // 依分配判斷註記：
    //   同族 / 戰型 / 擊種：分配了該類的 2 顆以上 (例如同族加擊 + 同族加擊速 + 速必 → 同族)
    //   雙削：分配了將消與兵消
    //   符合兩種以上 (例如同族 2 顆 + 戰型 2 顆) 時判斷不出來，不加註記
    const TYPE_TAGS = ['同族', '戰型', '擊種'];
    function matchCharacterTags(name) {
        const fruits = (state.fruitAssignments[name] || []).filter(Boolean);
        const inCategory = (fruit, tag) => (state.fruitCategories[tag] || []).includes(fruit) || fruit.startsWith(tag);
        const matches = TYPE_TAGS.filter((tag) => fruits.filter((f) => inCategory(f, tag)).length >= 2);
        if (fruits.includes('將消') && fruits.includes('兵消')) matches.push('雙削');
        return matches;
    }

    // 依分配更新所有主力角色的註記：加上、換掉或拿掉
    //   (還沒分配任何果實的角色不動，避免拿掉預先手動加的註記)
    async function autoTagAllCharacters() {
        if (editDisabled()) return;
        if (ownedSlot.isOwned(state)) {
            const changes = state.units.filter((id) => (state.unitFruits[id] || []).some(Boolean) && ownedUnits.has(id))
                .map((name) => ({ name, tag: expectedCharacterTag(name) }))
                .filter(({ name, tag }) => tag !== null && (ownedUnits.get(name).tags
                    .filter((value) => PRESETS.some((preset) => preset.tag === value)).join('、') !== tag));
            if (!changes.length) return customAlert('所有角色的註記都已經和分配相符。');
            const preview = changes.slice(0, 10).map(({ name, tag }) => `${characterLabel(name)} → ${tag || '移除分配註記'}`).join('\n');
            if (await confirmEdit(`會更新 ${changes.length} 個角色的註記：\n${preview}`, '依分配自動加註記')
                && await editOwnedTags(changes)) customAlert(`已更新 ${changes.length} 個角色的註記。`);
            return;
        }
        const renamedTo = (name, tag) => (tag ? `${stripTag(name)}(${tag})` : stripTag(name));
        const changes = state.characters
            .filter((name) => (state.fruitAssignments[name] || []).some(Boolean))
            .map((name) => ({ name, tag: expectedCharacterTag(name) }))
            .filter(({ name, tag }) => tag !== null && renamedTo(name, tag) !== name);
        if (changes.length === 0) return customAlert('所有角色的註記都已經和分配相符。');

        const preview = changes.slice(0, 10).map(({ name, tag }) => `${name} → ${renamedTo(name, tag)}`).join('\n');
        const more = changes.length > 10 ? `\n……等 ${changes.length} 個` : '';
        if (!(await confirmEdit(`會更新 ${changes.length} 個角色的註記：\n${preview}${more}`, '依分配自動加註記'))) return;

        const notices = [];
        let done = 0;
        changes.forEach(({ name, tag }) => {
            const { notice } = tagCharacter(name, tag);
            if (notice) notices.push(notice);
            else done++;
        });
        commit();
        customAlert([`已更新 ${done} 個角色的註記。`, ...notices].join('\n'), '完成');
    }

    async function renameCharacter(oldName, type) {
        if (editDisabled()) return;
        if (ownedSlot.isOwned(state)) return renameOwnedCharacter(oldName);
        const context = editContext();
        const newName = await customInput(`請輸入「${oldName}」的新名稱：`, oldName);
        if (!newName || newName === oldName || !stillEditing(context)) return;

        const error = renameCharacterData(oldName, newName, type);
        if (error) return customAlert(error);

        commit();
        customAlert(`已將「${oldName}」更名為「${newName}」。`);

        if (type === 'main') renderCharacters(DOM.modalCharacterSearch.value);
    }


    // =====================================================
    // 10. 事件綁定
    // =====================================================
    function bindSlotEvents() {
        DOM.saveSlotSelect.onchange = (e) => changeSlot(e.target.value);
        DOM.addSlotBtn.onclick = addSlot;
        DOM.deleteSlotBtn.onclick = deleteSlot;

        DOM.renameSlotBtn.onclick = async () => {
            if (editDisabled()) return;
            const context = editContext();
            const newName = await customInput('請輸入此存檔的名稱：', state.recordName);
            if (newName !== null && stillEditing(context)) { // 允許空字串 (清除名稱)
                state.recordName = newName;
                recordHistory();
                saveData();
                updateTitle();
            }
        };

        if (DOM.logoutBtn) {
            DOM.logoutBtn.onclick = async () => {
                const { signOut } = window.firebaseModules || {};
                if (!auth || !signOut) return location.reload();
                if (blockedByAuth()) return;
                const uid = currentUser ? currentUser.uid : null;

                // 登出前先確保未儲存的變更已送出 (登出後畫面會換回本機資料)；失敗時由使用者決定
                const outcome = await ensureSaved('登出');
                if (outcome === 'cancelled') return;
                const discard = outcome === 'discard';
                const discardRev = editRev;

                // 已關掉的分頁留下的草稿 (還活著的分頁的不碰)：併進同一個確認，下載備份並清除後才登出
                const orphans = uid ? await findOrphanDrafts(uid) : [];
                if (orphans.length > 0) {
                    if (!discard) {
                        const labels = [...new Set(orphans.map((d) => `【${slotLabelOf(d.slot)}】`))].join('、');
                        const choice = await customChoice(
                            `這台裝置上還有 ${orphans.length} 份已關閉分頁留下、尚未上傳的修改 (${labels})。登出前要先處理掉。`,
                            '⚠️ 還有未上傳的修改',
                            [
                                { value: 'clear', label: '下載備份並清除後登出', cls: 'btn-red' },
                                { value: 'cancel', label: '取消', cls: 'btn-gray' }
                            ]
                        );
                        if (choice !== 'clear') return;
                    }
                    downloadDraftBackups(orphans.map((d) => ({ slot: d.slot, data: d.data })));
                }

                // 等待期間又有修改：沒放棄的回頭再存一次；已選放棄的補下載最新內容
                if (!discard && hasUnsaved()) return DOM.logoutBtn.onclick();
                if (discard && editRev !== discardRev) {
                    downloadJson(pickData(), `${state.recordName || '果實分配'}_未上傳備份_${dateStamp(true)}.json`);
                }

                const ownSlot = currentSlot;
                logoutIntent = { uid, discard };
                try {
                    await signOut(auth);
                } catch (error) {
                    // 登出失敗：什麼都不丟 (草稿與未存標記都還在)
                    logoutIntent = null;
                    console.error('Sign out error', error);
                    return customAlert('登出失敗，請稍後再試一次。你的修改沒有被丟掉。', '登出');
                }
                sessionStorage.removeItem(USER_CACHE_KEY);
                // 登出成功：已處理完的草稿一併清掉，本機不留下
                if (uid) {
                    if (discard) removeMyDrafts(uid, ownSlot);
                    orphans.forEach((d) => draftStore.remove(d.key));
                }
                logoutIntent = null;
                customAlert('已成功登出，畫面已切換為這台電腦的本機資料。', '登出');
            };
        }

        if (DOM.loginBtn) {
            DOM.loginBtn.onclick = async () => {
                const { GoogleAuthProvider, signInWithPopup } = window.firebaseModules || {};
                if (!auth || !GoogleAuthProvider) return customAlert('雲端服務尚未載入完成，請稍後再試。');
                try {
                    const provider = new GoogleAuthProvider();
                    provider.setCustomParameters({ prompt: 'select_account' });
                    await signInWithPopup(auth, provider);
                } catch (error) {
                    console.error('Login failed', error);
                    if (error.code !== 'auth/popup-closed-by-user') customAlert(`登入失敗：${error.message}`);
                }
            };
        }
    }

    function bindModalEvents() {
        const close = (modal) => {
            if (modal.id !== 'ownedUpgradeModal' || !migrationBusy) toggleModal(modal, false);
        };
        document.querySelectorAll('.close-modal, .close-btn-action, .transfer-close').forEach((btn) => {
            btn.onclick = () => close(btn.closest('.modal'));
        });

        window.onclick = (e) => {
            if (e.target.classList.contains('modal')) close(e.target);
        };

        DOM.confirmTransferBtn.onclick = performTransfer;
        DOM.confirmPullBtn.onclick = performPull;

        $('showCharacterList').onclick = () => {
            DOM.modalCharacterSearch.value = '';
            renderCharacters();
            toggleModal(DOM.characterModal, true);
        };
    }

    function bindTabEvents() {
        DOM.tabBtns.forEach((btn) => {
            btn.onclick = () => {
                DOM.tabBtns.forEach((b) => b.classList.remove('active'));
                DOM.tabContents.forEach((c) => c.classList.remove('active'));

                btn.classList.add('active');
                $(btn.dataset.tab).classList.add('active');
                if (btn.dataset.tab === 'tab-overview') renderOverviewCards();
            };
        });
    }

    // ---- 備份檔 (下載 / 載入) ----
    // 單一存檔：直接是存檔資料；全部存檔：{ type: ALL_SLOTS_TYPE, exportedAt, slots: [{ name, data }] }
    const ALL_SLOTS_TYPE = 'fruit_assign_all_slots';

    // ---- 持有清單：依登入身分載入，跨分頁有變更時重讀 ----
    const ownedStorage = {
        getItem: (key) => localStorage.getItem(key),
        setItem: (key, value) => localStorage.setItem(key, value),
        get length() { return localStorage.length; },
        key: (index) => localStorage.key(index)
    };
    const localOwnedStore = O?.createLocalStore({ storage: ownedStorage, locks: navigator.locks });
    const ownedChannel = O && typeof BroadcastChannel === 'function' ? new BroadcastChannel(O.LOCAL_KEY) : null;
    const ownedScope = (uid) => JSON.stringify([envAppId, uid ?? null]);
    const ownedId = (prefix) => O.makeId(prefix, crypto.randomUUID());
    const sameRoster = (a, b) => sameContent(a, b, ['accounts', 'units']);

    function checkOwnedContext(context) {
        if (!context || context !== ownedContext || context.epoch !== authEpoch
            || (auth && (auth.currentUser?.uid ?? null) !== context.uid)) throw new Error('登入狀態已變更，請重新操作。');
    }

    function getOwnedDocRef(uid, name) {
        const { doc } = window.firebaseModules;
        const paths = sharedPaths();
        const path = name === 'accounts' ? paths?.ownedAccounts?.(envAppId, uid) : paths?.ownedUnits?.(envAppId, uid, name);
        return doc(db, ...(path || ['artifacts', envAppId, 'users', uid, 'owned_data',
            name === 'accounts' ? 'owned_accounts' : 'owned_units_' + name]));
    }

    async function readCloudOwnedRoster(tx, uid, accountId) {
        const snap = await tx.get(getOwnedDocRef(uid, 'accounts'));
        const accounts = snap.exists() ? snap.data().accounts : [];
        const entries = await Promise.all(accounts.filter(({ id }) => !accountId || id === accountId).map(async ({ id }) => {
            const saved = await tx.get(getOwnedDocRef(uid, id));
            return [id, saved.exists() ? saved.data().units : []];
        }));
        return { accounts, units: Object.fromEntries(entries) };
    }

    function cloudOwnedStore(context, beforeTransaction) {
        const { uid, key } = context;
        const { runTransaction } = window.firebaseModules;
        const ref = (name) => getOwnedDocRef(uid, name);
        const transact = (work) => runTransaction(db, async (tx) => {
            checkOwnedContext(context);
            const finish = await beforeTransaction?.(tx);
            const result = await work({
                async get(name) {
                    const snap = await tx.get(ref(name));
                    checkOwnedContext(context);
                    return snap.exists() ? snap.data() : null;
                },
                set(name, data) {
                    checkOwnedContext(context);
                    tx.set(ref(name), data);
                }
            });
            checkOwnedContext(context);
            finish?.();
            return result;
        });
        return O.createCloudStore({
            localStore: localOwnedStore, storage: ownedStorage, locks: navigator.locks, key, uid, transact,
            confirmImport: () => {
                checkOwnedContext(context);
                const accepted = window.confirm('這台裝置的本機清單已併入另一個帳號，要也併入目前登入的帳號嗎？');
                context.declinedLocalImport = !accepted;
                return accepted;
            },
            onInvalidLocal: () => { context.warning = '本機持有清單格式錯誤，未併入雲端。'; },
            backup: (data) => downloadJson(data, `持有清單_雲端備份_${dateStamp(true)}.json`)
        });
    }

    function openOwnedStore(user, { refresh = true } = {}) {
        const uid = user?.uid ?? null;
        const context = { uid, epoch: authEpoch, key: ownedScope(uid), roster: null, queue: Promise.resolve() };
        ownedContext = context;
        context.store = uid && O ? cloudOwnedStore(context) : localOwnedStore;
        renderOwnedControls();
        if (refresh) refreshOwnedStore();
    }

    async function readOwnedSlots(context) {
        checkOwnedContext(context);
        const cloud = context.uid && slotSource === 'cloud';
        const getDoc = window.firebaseModules?.getDoc;
        const listSnap = cloud ? await getDoc(getSlotListDocRef(context.uid)) : null;
        if (cloud && !listSnap.exists()) throw new Error('找不到雲端存檔清單。');
        const list = cloud ? parseSlotListDoc(listSnap.data()) : { ids: readLocalSlotList(), names: getSlotNameCache() };
        const ids = [...new Set(['default', ...list.ids])];
        return Promise.all(ids.map(async (id) => {
            const snap = cloud ? await getDoc(getCloudDocRef(context.uid, id)) : null;
            const data = cloud ? (snap.exists() ? pickFields(snap.data()) : createDefaultState()) : readLocalSlotData(id, { raw: true });
            const name = list.names[id] || slotLabelOf(id);
            checkOwnedContext(context);
            return { id, name, data, version: snap ? snapVersion(snap) : null };
        }));
    }

    function enqueueOwned(context, work) {
        const result = context.queue.then(() => {
            checkOwnedContext(context);
            if (!context.store) throw new Error('無法載入持有清單元件，請重新整理。');
            return work();
        });
        context.queue = result.catch(() => {});
        return result;
    }

    async function readOwnedRoster(context) {
        const imported = context.uid && !context.ready;
        const roster = imported ? await context.store.importLocal() : await context.store.read();
        checkOwnedContext(context);
        context.roster = roster;
        context.ready = true;
        context.error = '';
        if (imported) ownedChannel?.postMessage(context.key);
        return roster;
    }

    function refreshOwnedStore({ render = true } = {}) {
        const context = ownedContext;
        if (!context || ownedBusy || migrationBusy) return Promise.resolve();
        return enqueueOwned(context, async () => {
            await readOwnedRoster(context);
            if (render) renderAll();
            if (ownedSlot.isOwned(state) && DOM.sortCharacterBy.value === 'gacha_date_desc') await refreshOwnedDates(context);
            await refreshUpgradeButton(context);
        }).catch((error) => {
            if (context !== ownedContext) return;
            context.error = '無法讀取持有清單：' + error.message;
            renderOwnedControls();
        });
    }

    async function refreshOwnedDates(context = ownedContext) {
        if (!context || !ownedSlot.isOwned(state)) return;
        try {
            const { records } = await loadGachaRecords();
            checkOwnedContext(context);
            context.drawDates = new Map(records.map(({ id, date, event }) =>
                [String(id), { rid: String(id), date, event }]));
            if (DOM.sortCharacterBy.value === 'gacha_date_desc') renderTable();
        } catch (error) {
            console.warn('[OWNED] 無法讀取抽卡日期', error);
        }
    }

    async function refreshUpgradeButton(context = ownedContext) {
        if (!context || !authSettled || isCloudLoading) return;
        const button = $('ownedUpgradeBtn');
        try {
            const slots = await readOwnedSlots(context);
            if (context === ownedContext) button.hidden = !slots.some(({ data }) => window.MSOwnedMigrate.needsMigration(data));
        } catch (error) {
            if (context !== ownedContext) return;
            button.hidden = ownedSlot.isOwned(state);
            console.warn('[OWNED] 無法檢查存檔版本', error);
        }
    }

    const ownedAccount = () => ownedSlot.activeAccount(ownedContext?.roster, state.ownedAccountId);
    const editNotice = () => {
        if (ownedStorageError) return ownedStorageError;
        if (state.ownedMigrationDeferred) return '此存檔保留為舊版唯讀。可從「升級到持有角色清單」重新選擇帳號。';
        if (!ownedSlot.isOwned(state)) return '';
        if (ownedContext?.error) return ownedContext.error + ' 已暫停編輯。';
        if (!ownedContext?.roster || isCloudLoading) return '正在確認持有帳號，暫停編輯。';
        if ((ownedContext.uid && slotSource !== 'cloud') || !ownedAccount()) {
            return '目前的持有清單找不到此存檔綁定的帳號，已暫停編輯。請確認登入狀態或在持有清單還原帳號。';
        }
        return '';
    };
    const editDisabled = () => ownedBusy || migrationBusy || !!editNotice();
    const editContext = () => `${currentSlot}|${saveEpoch()}`;
    const stillEditing = (context) => context === editContext() && !editDisabled();
    async function confirmEdit(message, title) {
        const context = editContext();
        return !editDisabled() && await customConfirm(message, title) && stillEditing(context);
    }

    function syncOwnedNames() {
        const units = ownedAccount() ? ownedContext.roster.units[state.ownedAccountId] || [] : [];
        ownedUnits = new Map(units.map((unit) => [unit.id, unit]));
        ownedNumbers = ownedSlot.numberUnits([...(state.units ?? []), ...(state.storageUnits ?? [])]
            .map((id) => ownedUnits.get(id)).filter(Boolean));
    }

    function renderOwnedControls() {
        const notice = $('ownedSlotNotice');
        notice.textContent = editNotice() || ownedContext?.warning || '';
        notice.hidden = !notice.textContent;
        DOM.gachaImportBtn.textContent = ownedSlot.isOwned(state) ? '➕ 加入角色' : '🎰 從抽卡統計匯入';
        const selectors = [
            '#newCharacter', '#addCharacter', '#gachaImportBtn', '#resetCharacterList', '#newStorageChar', '#addStorageChar',
            '#newFruitName', '#newFruitCategory', '#addFruit', '#deleteFruitBtn', '#confirmDeleteFruit',
            '#resetBank', '#bankFruitSelectors select', '#bankFruitSelectors button', '#storageTableBody select',
            '#storageTableBody button', '#fruitTableBody select', '#fruitTableBody input', '#fruitTableBody button',
            '#characterList button', '#presetCharacter', ...PRESETS.map(({ btnId }) => '#' + btnId),
            '#autoTagCharacters', '#resetPresetCharacter', '#resetAssignments', '#renameSlotBtn', '#resetAllData',
            '#confirmTransferBtn', '#confirmPullBtn'
        ];
        const disabled = editDisabled();
        document.querySelectorAll(selectors.join(',')).forEach((control) => { control.disabled = disabled; });
        updateHistoryButtons();
        $('ownedUpgradeBtn').disabled = ownedBusy || migrationBusy;
    }

    function withBindingLock(context, work) {
        const run = () => { checkOwnedContext(context); return work(); };
        return navigator.locks ? navigator.locks.request('ms.fruit.bind.' + context.key, run) : run();
    }

    async function cloudBindings(tx, uid) {
        const snap = await tx.get(getSlotListDocRef(uid));
        const list = parseSlotListDoc(snap.exists() ? snap.data() : null);
        const slots = await Promise.all([...new Set(['default', ...list.ids])].map(async (id) => {
            const saved = await tx.get(getCloudDocRef(uid, id));
            return { id, data: saved.exists() ? saved.data() : {}, version: snapVersion(saved), exists: saved.exists() };
        }));
        return { snap, list, slots };
    }

    function checkBinding(slots, id, accountId) {
        if (ownedSlot.hasBinding(slots, accountId, id)) {
            throw new Error('這個持有帳號已綁定其他存檔。');
        }
    }

    async function createBoundSlot(context, data, outcome) {
        outcome ??= await ensureSaved('新增存檔');
        if (outcome === 'cancelled') return false;
        checkOwnedContext(context);
        const id = `slot_${Date.now()}_${crypto.randomUUID().slice(0, 4)}`;
        if (context.uid) {
            const { uid } = context;
            const { runTransaction } = window.firebaseModules;
            const result = await runTransaction(db, async (tx) => {
                const { snap, list, slots } = await cloudBindings(tx, uid);
                const ref = getCloudDocRef(uid, id);
                const target = await tx.get(ref);
                checkOwnedContext(context);
                if (!list.exists || slotSource !== 'cloud') throw new Error('雲端存檔清單尚未就緒。');
                if (target.exists()) throw new Error('存檔識別字重複，請重試。');
                checkBinding(slots, id, data.ownedAccountId);
                ownedSlot.resolveBinding(data, await readCloudOwnedRoster(tx, uid, data.ownedAccountId));
                checkOwnedContext(context);
                const ids = [...new Set(['default', ...list.ids, id])];
                const names = { ...list.names, ...(data.recordName ? { [id]: data.recordName } : {}) };
                const lastUpdated = new Date();
                const version = nextVersion(snap);
                tx.set(ref, { ...data, version: 1, lastUpdated });
                tx.set(getSlotListDocRef(uid), { slots: ids.map((slotId) => ({ id: slotId, name: names[slotId] || '' })), version, lastUpdated });
                return { ids, names, exists: true, version, stamp: lastUpdated.getTime() };
            });
            checkOwnedContext(context);
            slotListBase = result;
            useCloudSlotList(result.ids, result.names);
            cacheCloudSlotList();
        } else {
            checkBinding(await readOwnedSlots(context), id, data.ownedAccountId);
            checkOwnedContext(context);
            ownedSlot.resolveBinding(data, context.store.read());
            writeLocalOwnedSlot(id, data, { copyLegacy: true });
            const ids = [...readLocalSlotList(), id];
            if (!store.set(LOCAL_SLOT_LIST_KEY, JSON.stringify(ids))) {
                store.remove(localKeyFor(id, OWNED_SLOT_KEY));
                throw new Error('本機存檔清單寫入失敗。');
            }
            useLocalSlotList();
        }
        renderSlotOptions();
        if (outcome === 'discard') discardUnsaved();
        const switched = await changeSlotCore(id);
        checkOwnedContext(context);
        return switched && currentSlot === id;
    }

    async function addBoundSlot() {
        const context = ownedContext;
        slotOpBusy = true;
        try {
            checkOwnedContext(context);
            if (!context.roster || context.error || (context.uid && slotSource !== 'cloud')) throw new Error('持有清單或存檔尚未就緒。');
            const accounts = ownedSlot.availableAccounts(context.roster, await readOwnedSlots(context));
            const choice = await customChoice('請選擇這個新存檔要綁定的持有帳號。每個帳號只能綁一個存檔。', '新增存檔・綁定持有帳號', [
                ...accounts.map(({ id, name }) => ({ value: id, label: name, cls: 'btn-blue' })),
                { value: 'new', label: '新建持有帳號', cls: 'btn-green' }
            ]);
            if (choice === null) return;
            const name = choice === 'new' ? await customInput('請輸入新持有帳號的名稱：') : null;
            if (choice === 'new' && !name) return;
            const outcome = await ensureSaved('新增存檔');
            if (outcome === 'cancelled') return;
            await withBindingLock(context, async () => {
                const id = choice === 'new' ? ownedId('a') : choice;
                context.roster = await enqueueOwned(context, () => choice === 'new'
                    ? context.store.update((data) => {
                        checkOwnedContext(context);
                        return O.addAccount(data, { id, name, now: Date.now() });
                    }) : context.store.read());
                checkOwnedContext(context);
                if (!ownedSlot.activeAccount(context.roster, id)) throw new Error('找不到可綁定的帳號。');
                try {
                    const created = await createBoundSlot(context, { ...ownedSlot.empty(id), recordName: '',
                        fruitCategories: cloneDefaultFruits(), bankAssignments: normalizeBank() }, outcome);
                    if (choice === 'new' && context.uid) ownedChannel?.postMessage(context.key);
                    if (created) customAlert('已新增空白存檔。');
                } catch (error) {
                    if (choice === 'new') {
                        try {
                            await enqueueOwned(context, async () => {
                                let slots;
                                const store = context.uid ? cloudOwnedStore(context, async (tx) => {
                                    ({ slots } = await cloudBindings(tx, context.uid));
                                }) : context.store;
                                if (!context.uid) slots = await readOwnedSlots(context);
                                context.roster = await store.update((latest) => {
                                    checkOwnedContext(context);
                                    return ownedSlot.trashUnboundAccount(O, latest, slots, id, Date.now());
                                });
                            });
                            if (context.uid) ownedChannel?.postMessage(context.key);
                        } catch (cleanupError) {
                            throw new Error(error.message + ' 新建帳號清理失敗：' + cleanupError.message, { cause: error });
                        }
                    }
                    throw error;
                }
            });
        } catch (error) {
            customAlert('無法新增存檔：' + error.message);
        } finally {
            slotOpBusy = false;
            refreshUpgradeButton();
        }
    }

    async function updateOwned(edit, afterSave, rewriteDraw) {
        if (editDisabled() || !ownedSlot.isOwned(state)) return false;
        const context = ownedContext;
        const slotContext = editContext();
        const accountId = state.ownedAccountId;
        ownedBusy = true;
        renderOwnedControls();
        const check = () => {
            checkOwnedContext(context);
            if (slotContext !== editContext() || state.ownedAccountId !== accountId) throw new Error('存檔已變更，請重新操作。');
        };
        try {
            const now = Date.now();
            const roster = await enqueueOwned(context, () => {
                const store = rewriteDraw ? ownedStoreWithDrawRename(context, rewriteDraw) : context.store;
                return store.update((latest) => {
                    check();
                    if (!ownedSlot.activeAccount(latest, accountId)) throw new Error('找不到綁定的持有帳號。');
                    return edit(latest, accountId, now);
                });
            });
            check();
            context.roster = roster;
            if (context.uid) ownedChannel?.postMessage(context.key);
            afterSave?.(roster.units[accountId] || []);
            return true;
        } catch (error) {
            if (context === ownedContext) customAlert('更新持有清單失敗：' + error.message);
            return false;
        } finally {
            ownedBusy = false;
            renderAll();
        }
    }

    function addOwnedToSlot(units, ids, target) {
        const next = ownedSlot.addUnits(pickData(), units, ids, target);
        state.units = next.units;
        state.storageUnits = next.storageUnits;
        commit();
    }

    async function addNewOwned(input, target) {
        const name = input.value.trim();
        if (!name) return;
        const id = ownedId('u');
        const cid = lookupOwnedCid(name);
        if (await updateOwned((data, accountId, now) => O.addUnit(data, accountId, { id, name, cid, now }),
            (units) => addOwnedToSlot(units, [id], target))) input.value = '';
    }

    function lookupOwnedCid(name) {
        const pools = window.CharacterPools;
        return characterRoster && pools ? O.characterId(pools.buildCharacterIndex(characterRoster), name, pools.lookupCharacter) : null;
    }

    function removeCharacter(id, target) {
        if (ownedSlot.isOwned(state)) {
            const next = ownedSlot.removeUnit(pickData(), id, target);
            for (const field of ownedSlot.fields) state[field] = next[field];
        } else if (target === 'storage') {
            state.storageCharacters = state.storageCharacters.filter((name) => name !== id);
            delete state.storageAssignments[id];
        } else {
            state.characters = state.characters.filter((name) => name !== id);
            delete state.fruitAssignments[id];
            delete state.fruitObtained[id];
        }
    }

    function editOwnedTags(changes) {
        return updateOwned((data, accountId, now) => {
            for (const { name: id, tag } of changes) {
                const unit = data.units[accountId]?.find((item) => item.id === id);
                if (!unit) throw new Error('找不到要更新註記的角色。');
                const tags = unit.tags.filter((value) => !PRESETS.some((preset) => preset.tag === value));
                if (tag) tags.push(tag);
                if (tags.length === unit.tags.length && tags.every((value) => unit.tags.includes(value))) continue;
                data = O.setUnitTags(data, accountId, id, tags, now);
            }
            return data;
        });
    }

    function renameDrawRecord(records, from, name, renameName) {
        if (!Array.isArray(records)) throw new Error('抽卡紀錄格式錯誤。');
        const index = records.findIndex((row) => row && String(row.id) === from.rid);
        if (index < 0) throw new Error('找不到這隻角色的抽卡紀錄。');
        const record = records[index];
        const notes = window.GachaNotes.renameOneCharacter(record.notes, record.tag, from.name, name, renameName);
        if (notes === record.notes) return records;
        const next = records.slice();
        next[index] = { ...record, notes };
        return next;
    }

    function ownedStoreWithDrawRename(context, rewriteDraw) {
        if (context.uid) {
            const ref = gachaCloudRef(context.uid);
            return cloudOwnedStore(context, async (tx) => {
                const snap = await tx.get(ref);
                if (!snap.exists()) throw new Error('找不到雲端抽卡紀錄。');
                const records = snap.data().records;
                const updated = rewriteDraw(records);
                // 先驗證並更新持有清單，再一起提交兩份資料。
                if (updated !== records) return () => tx.set(ref, {
                    records: updated, version: nextVersion(snap), lastUpdated: new Date()
                }, { merge: true });
            });
        }

        return O.createLocalStore({
            locks: navigator.locks,
            storage: {
                ...ownedStorage,
                setItem(key, value) {
                    checkOwnedContext(context);
                    const raw = localStorage.getItem(GACHA_LOCAL_KEY);
                    if (raw === null) throw new Error('找不到本機抽卡紀錄。');
                    let records;
                    try { records = JSON.parse(raw); }
                    catch { throw new Error('本機抽卡紀錄格式錯誤。'); }
                    const updated = rewriteDraw(records);
                    const written = updated !== records ? JSON.stringify(updated) : null;
                    if (written !== null) localStorage.setItem(GACHA_LOCAL_KEY, written);
                    try {
                        ownedStorage.setItem(key, value);
                    } catch (error) {
                        try {
                            if (written !== null && localStorage.getItem(GACHA_LOCAL_KEY) === written) {
                                localStorage.setItem(GACHA_LOCAL_KEY, raw);
                            }
                        } catch (rollbackError) {
                            throw new Error('持有清單寫入失敗，也無法還原本機抽卡紀錄：' + rollbackError.message);
                        }
                        throw error;
                    }
                }
            }
        });
    }

    function sameOwnedSource(unit, name, renameName) {
        return unit.from && renameName(unit.from.name) === renameName(name);
    }

    function editOwnedUnit(data, accountId, unit, { name, cid, tags, syncDraw, renameName, now }) {
        const latest = data.units[accountId]?.find((item) => item.id === unit.id);
        if (!latest || !sameContent(latest, unit, ['name', 'tags', 'from'])) {
            throw new Error('角色名稱、註記或抽卡來源已在其他工具變更，請重新操作。');
        }
        if (name !== latest.name && sameOwnedSource(latest, name, renameName)) {
            return O.renameUnit(data, accountId, unit.id, { name, cid, now });
        }
        const next = O.setUnitTags(data, accountId, unit.id, tags, now);
        if (name === latest.name) return next;
        const source = {};
        if (syncDraw) {
            const target = renameName(name);
            let maxK = 0;
            for (const list of Object.values(data.units)) {
                for (const other of list) {
                    if (other !== latest && other.from?.rid === latest.from.rid && renameName(other.from.name) === target) {
                        maxK = Math.max(maxK, other.from.k);
                    }
                }
            }
            source.fromName = name;
            source.fromK = maxK + 1;
        }
        return O.renameUnit(next, accountId, unit.id, { name, cid, now, ...source });
    }

    async function renameOwnedCharacter(id) {
        const unit = ownedUnits.get(id);
        if (!unit || editDisabled()) return;
        const context = editContext();
        const name = await customInput(`請輸入「${characterLabel(id)}」的名稱：`, unit.name);
        if (!name || !stillEditing(context)) return;
        const linkedRename = unit.from && name !== unit.name;
        const fixes = linkedRename && name !== unit.from.name ? await loadCharacterRenames() : null;
        if (!stillEditing(context)) return;
        const renameName = (value) => window.CharacterPools?.fixCharacterName?.(fixes, value) ?? value;
        const sameSource = linkedRename && sameOwnedSource(unit, name, renameName);
        let tags = unit.tags;
        if (!sameSource) {
            const tagsInput = await customInput('請輸入角色註記，以頓號分隔。留空可清除註記。', unit.tags.join('、'));
            if (tagsInput === null || !stillEditing(context)) return;
            if (tagsInput !== unit.tags.join('、')) tags = tagsInput.split('、');
        }
        const cid = name === unit.name ? unit.cid : lookupOwnedCid(name);
        let syncDraw = false;
        if (linkedRename && !sameSource) {
            const choice = await customChoice('要如何處理這隻角色的抽卡紀錄？', '修改持有角色名稱', [
                { value: 'sync', label: '同步修改抽卡紀錄（建議）', cls: 'btn-green' },
                { value: 'owned', label: '只改持有角色（抽卡紀錄不變，之後兩邊名稱可能對不上）', cls: 'btn-gray' },
                { value: 'cancel', label: '取消，不改名', cls: 'btn-gray' }
            ]);
            if (choice === null || choice === 'cancel' || !stillEditing(context)) return;
            syncDraw = choice === 'sync';
        }
        const rewriteDraw = syncDraw ? (records) => renameDrawRecord(records, unit.from, name, renameName) : undefined;
        await updateOwned((data, accountId, now) => editOwnedUnit(data, accountId, unit,
            { name, cid, tags, syncDraw, renameName, now }), undefined, rewriteDraw);
    }

    async function openOwnedJoin() {
        const context = ownedContext;
        const slotContext = editContext();
        await refreshOwnedStore();
        if (context !== ownedContext || !stillEditing(slotContext)) return;
        const account = ownedAccount();
        if (!account) return;
        if (context.roster.units[account.id]?.some(({ from }) => from)) await refreshOwnedDates(context);
        if (context !== ownedContext || !stillEditing(slotContext) || ownedAccount()?.id !== account.id) return;
        const units = context.roster.units[account.id] || [];
        const groups = ownedSlot.groupUnits(state, units);
        const added = new Set([...state.units, ...state.storageUnits]);
        const searchable = new Set(groups.added.map(({ id }) => id));
        const months = ownedSlot.joinMonths([...groups.pending, ...groups.added], context.drawDates);
        const firstMonth = [...months].find(([month, records]) => /^\d/.test(month)
            && records.some(({ units }) => units.some(({ id }) => !searchable.has(id))))?.[0];
        const trashTitle = '角色垃圾桶';
        const trashMonths = ownedSlot.joinMonths(groups.trashed, context.drawDates);
        const missingDates = '讀不到抽卡日期';
        const hasMissingDates = months.has(missingDates) || trashMonths.has(missingDates);
        months.set(trashTitle, [...trashMonths.values()].flat());
        const orderedUnits = [...months.values()].flatMap((records) => records.flatMap(({ units }) => units));
        const labels = new Map([...months.values()].flatMap((records) =>
            records.flatMap(({ units }) => [...ownedSlot.joinUnitLabels(units, nameText)])));
        const selected = new Set();
        const expanded = new Set(firstMonth ? [firstMonth] : []);
        const list = $('ownedJoinList');
        $('ownedJoinTitle').textContent = `加入角色到「${slotLabelOf(currentSlot)}」存檔`;
        $('ownedJoinAccount').textContent = `從帳號「${account.name}」的角色中挑選`;
        $('ownedJoinDatesNotice').hidden = !hasMissingDates;
        const search = $('ownedJoinSearch');
        const selectedOnly = $('ownedJoinSelectedOnly');
        const mainButton = $('ownedJoinMain');
        const storageButton = $('ownedJoinStorage');
        search.value = '';
        selectedOnly.checked = false;
        const updateCount = () => {
            $('ownedJoinCount').textContent = `已選 ${selected.size} 隻`;
            mainButton.textContent = `加入主力（${selected.size}）`;
            storageButton.textContent = `加入倉庫（${selected.size}）`;
        };
        const renderRow = (unit) => {
            const { id } = unit;
            const disabled = searchable.has(id);
            const status = disabled ? '已在這個存檔' : added.has(id) ? '已在此存檔，只會還原' : '';
            const query = search.value.trim();
            const match = query && ownedSlot.joinMatchName(unit, query, nameText, nameDisplay?.characterNames);
            return `<label class="gi-row${disabled ? ' owned-join-disabled' : ''}">
                <input type="checkbox" value="${escapeHtml(id)}"${disabled ? ' disabled' : ''}${selected.has(id) ? ' checked' : ''}>
                <span>${escapeHtml(labels.get(id))}${status ? ` <small>${status}</small>` : ''}${match ? `<small class="owned-join-match">符合：${escapeHtml(match)}</small>` : ''}</span>
            </label>`;
        };
        const render = () => {
            const query = search.value.trim();
            const filtering = Boolean(query || selectedOnly.checked);
            const visible = (unit) => selectedOnly.checked ? selected.has(unit.id)
                : query ? ownedSlot.matchesJoinUnit(unit, query, nameText, nameDisplay?.characterNames)
                    : !searchable.has(unit.id);
            list.innerHTML = [...months].map(([month, records]) => {
                const visibleRecords = records.map((record) => ({ ...record, units: record.units.filter(visible) }))
                    .filter(({ units }) => units.length);
                const count = visibleRecords.reduce((sum, { units }) => sum + units.length, 0);
                const trash = month === trashTitle;
                if (!count && (!trash || filtering)) return '';
                const open = filtering || expanded.has(month);
                const body = open ? visibleRecords.map(({ title, units }) => `<div class="gi-group">
                    ${title ? `<div class="gi-group-title">${escapeHtml(title)}</div>` : ''}
                    ${units.map(renderRow).join('')}
                </div>`).join('') : '';
                return `<div class="gi-month">
                    <button type="button" class="gi-month-title" data-month="${escapeHtml(month)}" aria-expanded="${open}">
                        <span>${open ? '▾' : '▸'} ${escapeHtml(trash ? `${month}（${groups.trashed.length}）` : month)}</span>
                        <span class="gi-month-count">${trash ? '勾了加入時會先還原' : `${count} 隻`}</span>
                    </button>${body}
                </div>`;
            }).join('') || '<p class="gi-empty">沒有符合的角色</p>';
        };
        search.oninput = selectedOnly.onchange = () => {
            render();
            list.scrollTop = 0;
        };
        list.onclick = (event) => {
            const button = event.target.closest('.gi-month-title');
            if (!button || search.value.trim() || selectedOnly.checked) return;
            const month = button.dataset.month;
            if (expanded.has(month)) expanded.delete(month);
            else expanded.add(month);
            const index = [...list.querySelectorAll('.gi-month-title')].indexOf(button);
            const scrollTop = list.scrollTop;
            render();
            list.scrollTop = scrollTop;
            list.querySelectorAll('.gi-month-title')[index].focus({ preventScroll: true });
        };
        list.onchange = ({ target }) => {
            if (target.type !== 'checkbox' || target.disabled) return;
            if (target.checked) selected.add(target.value);
            else selected.delete(target.value);
            updateCount();
            if (selectedOnly.checked) render();
        };
        const add = async (target) => {
            if (!stillEditing(slotContext)) return;
            const ids = orderedUnits.filter(({ id }) => selected.has(id)).map(({ id }) => id);
            if (!ids.length) return customAlert('請先勾選要加入的角色');
            const ok = await updateOwned((data, accountId, now) => {
                for (const id of ids) {
                    const unit = data.units[accountId]?.find((item) => item.id === id);
                    if (!unit) throw new Error('選取的角色已無法使用，請重新開啟加入視窗。');
                    if (unit.state === 'trashed') data = O.restoreUnit(data, accountId, id, now);
                }
                return data;
            }, (latest) => addOwnedToSlot(latest, ids, target));
            if (ok) toggleModal($('ownedJoinModal'), false);
        };
        mainButton.onclick = () => add('main');
        storageButton.onclick = () => add('storage');
        updateCount();
        render();
        list.scrollTop = 0;
        toggleModal($('ownedJoinModal'), true);
    }

    // ---- 搬移：先下載備份，確認計畫，再按順序寫入持有清單和存檔 ----
    async function writeMigrationSlot(context, slot, original) {
        checkOwnedContext(context);
        const { id, data } = slot;
        const migrated = ownedSlot.isOwned(data);
        if (migrated) ownedSlot.validate(data);
        const fields = migrated
            ? Object.fromEntries(ownedSlot.fields.map((field) => [field, data[field]]))
            : { ownedMigrationDeferred: true };
        if (!context.uid) {
            if (!readLocalSlotList().includes(id) || !sameContent(readLocalSlotData(id, { raw: true }), original.data, SLOT_FIELDS)) {
                throw new Error('本機存檔已變更，請重新預覽。');
            }
            if (migrated) {
                const slots = readLocalSlotList().map((slotId) => ({ id: slotId, data: readLocalSlotData(slotId) }));
                checkBinding(slots, id, data.ownedAccountId);
            }
            writeLocalOwnedSlot(id, fields);
            return;
        }
        const { uid } = context;
        const { runTransaction } = window.firebaseModules;
        await runTransaction(db, async (tx) => {
            const { slots } = await cloudBindings(tx, uid);
            checkOwnedContext(context);
            const latest = slots.find((item) => item.id === id);
            if (!latest || !isSameVersion(latest.version, original.version) || !sameContent(
                latest.exists ? pickFields(latest.data) : createDefaultState(), original.data, SLOT_FIELDS)) {
                throw new Error('雲端存檔已變更，請重新預覽。');
            }
            if (migrated) checkBinding(slots, id, data.ownedAccountId);
            const payload = { ...fields, ownedMigrationDeferred: !migrated,
                version: (latest.version.version ?? 0) + 1, lastUpdated: new Date() };
            tx.set(getCloudDocRef(uid, id), payload, { mergeFields: Object.keys(payload) });
        });
    }

    const migrationReasons = {
        unknownAccount: '找不到相符的抽卡帳號', ambiguousAccount: '有多個可能的抽卡帳號',
        sharedAccount: '帳號已綁定或有多個存檔共用', multipleOwnedAccounts: '有多個可能的持有帳號',
        trashedAccount: '持有帳號在垃圾桶'
    };
    const migrationAnomalies = {
        missingCid: '未對到名冊', trashedImport: '舊匯入垃圾桶', invalidImport: '舊匯入格式異常',
        missingTarget: '找不到果實角色', ambiguousTarget: '果實角色位置有歧義', multipleSources: '果實角色重複連結',
        multipleTargets: '抽卡來源連結超額', missingSource: '找不到抽卡來源', differentGachaAccount: '抽卡帳號不符',
        existingUnitConflict: '既有角色衝突', existingTrashedUnit: '既有角色在垃圾桶'
    };

    function showMigrationPreview(context, slots, records, base, roster) {
        const migrate = window.MSOwnedMigrate;
        const preview = $('ownedUpgradePreview');
        const status = $('ownedUpgradeStatus');
        const apply = $('ownedUpgradeApply');
        const rejected = new Set();
        const selections = {};
        const inputs = { slots, gachaRecords: records, existingRoster: base, roster, now: Date.now(),
            scope: context.key, idSeed: crypto.randomUUID() };
        const automatic = migrate.planMigration(inputs);
        const accounts = ownedSlot.availableAccounts(base, slots);
        const drawNames = [...new Set(records.map(({ account }) => account))];
        const section = (tag, content) => {
            const element = document.createElement(tag);
            element.textContent = content;
            return element;
        };
        const rows = section('div', '');
        const details = section('div', '');
        preview.replaceChildren(section('h4', '帳號對應'), rows, details);
        for (const [index, slot] of slots.entries()) {
            const row = section('div', '');
            row.className = 'gi-row';
            row.append(section('strong', slot.name));
            if (ownedSlot.isOwned(slot.data)) {
                row.append(section('span', '已升級 · ' + (base.accounts.find(({ id }) => id === slot.data.ownedAccountId)?.name
                    ?? slot.data.ownedAccountId)));
                rows.append(row);
                continue;
            }
            if (!migrate.needsMigration(slot.data)) continue;
            const inferred = automatic.slots[index];
            const decision = automatic.decisions.find(({ slotIndex }) => slotIndex === index);
            const gacha = document.createElement('select');
            gacha.setAttribute('aria-label', slot.name + '的抽卡帳號');
            gacha.append(new Option('無抽卡帳號', ''), ...drawNames.map((name) => new Option(name, name)));
            gacha.value = inferred.gachaName ?? decision?.candidates[0] ?? '';
            const destination = document.createElement('select');
            destination.setAttribute('aria-label', slot.name + '的持有帳號');
            const inferredName = automatic.roster.accounts.find(({ id }) => id === inferred.accountId)?.name;
            destination.append(
                new Option(decision ? `請選擇（${migrationReasons[decision.reason]}）` : `自動對應（${inferredName}）`, 'auto'),
                ...accounts.map(({ id, name }) => new Option(name, id)),
                new Option('新建持有帳號', 'new'),
                new Option('保留舊版唯讀', 'skip')
            );
            if (slot.data.ownedMigrationDeferred) {
                destination.value = 'skip';
                selections[index] = null;
            }
            const update = () => {
                if (destination.value === 'auto') delete selections[index];
                else selections[index] = destination.value === 'skip' ? null : {
                    accountId: destination.value, create: destination.value === 'new', gachaName: gacha.value || null
                };
                gacha.disabled = destination.value === 'auto' || destination.value === 'skip';
                recalculate();
            };
            destination.onchange = update;
            gacha.onchange = update;
            gacha.disabled = true;
            row.append(destination, gacha);
            rows.append(row);
        }

        function recalculate() {
            apply.hidden = false;
            apply.disabled = true;
            details.replaceChildren();
            try {
                const plan = migrate.planMigration({ ...inputs, accountSelections: selections, rejectedPairings: [...rejected] });
                const converted = migrate.applyMigration({ plan, slots });
                const result = { ...converted, slots: converted.slots.map((slot, index) =>
                    selections[index] === null && migrate.needsMigration(slot.data) && !slot.data.ownedMigrationDeferred
                        ? { ...slot, data: { ...slot.data, ownedMigrationDeferred: true } } : slot) };
                for (const slot of result.slots) if (ownedSlot.isOwned(slot.data)) ownedSlot.validate(slot.data);
                const pending = converted.report.slots.filter(({ status, slotIndex }) => status === 'pending' && selections[slotIndex] !== null);
                status.textContent = pending.length ? `還有 ${pending.length} 個存檔待確認帳號或處理角色衝突。`
                    : `將升級 ${converted.report.slots.filter(({ status }) => status === 'migrated').length} 個存檔。`;
                details.append(section('h4', '同名自動配對'), section('p', '預設全勾。取消勾選可讓該角色維持未連接。'));
                if (!plan.pairings.length) details.append(section('p', '無同名自動配對。'));
                if (plan.pairings.length) {
                    const table = document.createElement('table');
                    const header = table.createTHead().insertRow();
                    for (const label of ['保留', '果實存檔／角色', '抽卡來源', '候選']) header.append(section('th', label));
                    const body = table.createTBody();
                    for (const pairing of plan.pairings) {
                        const row = body.insertRow();
                        const check = document.createElement('input');
                        check.type = 'checkbox';
                        check.setAttribute('aria-label', '保留 ' + pairing.original + ' 的配對');
                        check.checked = !rejected.has(pairing.key);
                        check.onchange = () => {
                            if (check.checked) rejected.delete(pairing.key);
                            else rejected.add(pairing.key);
                            recalculate();
                            [...details.querySelectorAll('input')].find((input) => input.value === pairing.key)?.focus();
                        };
                        check.value = pairing.key;
                        row.insertCell().append(check);
                        row.insertCell().textContent = slots[pairing.slotIndex].name + '／' + pairing.original;
                        row.insertCell().textContent = [pairing.date, pairing.event || pairing.tag, pairing.from.name + ' #' + pairing.from.k].filter(Boolean).join(' ');
                        if (pairing.candidates > 1) {
                            const badge = section('strong', '多（' + pairing.candidates + '）');
                            badge.className = 'owned-multiple';
                            row.insertCell().append(badge);
                        } else row.insertCell().textContent = '1';
                    }
                    details.append(table);
                }
                const counts = new Map();
                for (const { type } of plan.anomalies) counts.set(type, (counts.get(type) || 0) + 1);
                details.append(section('h4', '異常摘要'), section('p', [...counts].map(([type, count]) =>
                    `${migrationAnomalies[type]} ${count} 項`).join('、') || '無異常。'),
                section('p', `孤立鍵 ${converted.report.orphans.length} 個。對不到角色的果實資料會保留在舊欄位。`));
                apply.disabled = !!pending.length || result.slots.every((slot, index) => slot === slots[index]);
                apply.onclick = () => applyOwnedMigration(context, slots, base, plan, result);
            } catch (error) {
                status.textContent = error.message;
            }
        }
        recalculate();
    }

    async function openOwnedMigration() {
        if (slotOpBusy || ownedBusy || migrationBusy || blockedByAuth()) return;
        const revision = ++upgradeRevision;
        const context = ownedContext;
        const modal = $('ownedUpgradeModal');
        const status = $('ownedUpgradeStatus');
        const confirm = $('ownedBackupReady');
        try {
            checkOwnedContext(context);
            if (!context.store || (context.uid && slotSource !== 'cloud')) throw new Error('持有清單或雲端存檔尚未就緒。');
            migrationBusy = true;
            renderOwnedControls();
            if (await ensureSaved('升級存檔') !== 'saved') return;
            const [slots, { records, allRecords }, base] = await Promise.all([
                readOwnedSlots(context), loadGachaRecords({ backup: true }), enqueueOwned(context, () => readOwnedRoster(context))
            ]);
            checkOwnedContext(context);
            const link = jsonDownloadLink({ type: ALL_SLOTS_TYPE, exportedAt: new Date().toISOString(),
                slots: slots.map(({ id, name, data }) => ({ id, name, data: ownedSlot.withSnapshot(data, base) })),
                gachaRecords: allRecords, base
            }, `果實分配_升級前備份_${dateStamp(true)}.json`);
            $('ownedBackupLink').replaceChildren(link);
            $('ownedUpgradePreview').replaceChildren();
            $('ownedUpgradePreview').inert = false;
            const apply = $('ownedUpgradeApply');
            apply.hidden = true;
            apply.textContent = '開始升級';
            apply.onclick = null;
            confirm.hidden = false;
            confirm.disabled = false;
            status.textContent = '備份包含全部存檔、抽卡紀錄和持有清單。瀏覽器若擋下載，請手動點連結。請確認備份已下載再繼續。';
            toggleModal(modal, true);
            link.click();
            confirm.onclick = async () => {
                if (migrationBusy || slotOpBusy || ownedBusy) return;
                confirm.disabled = true;
                status.textContent = '正在讀取角色名冊和名稱修正…';
                try {
                    checkOwnedContext(context);
                    const nameFixes = await loadCharacterRenames();
                    const roster = characterRoster ?? await fetch(CHARACTER_ROSTER_URL).then((response) => {
                        if (!response.ok) throw new Error('讀取角色名冊失敗（HTTP ' + response.status + '）');
                        return response.json();
                    });
                    checkOwnedContext(context);
                    if (revision !== upgradeRevision) return;
                    confirm.hidden = true;
                    showMigrationPreview(context, slots, records, base, { ...roster, nameFixes });
                } catch (error) {
                    if (revision !== upgradeRevision || context !== ownedContext) return;
                    status.textContent = '準備升級計畫失敗：' + error.message;
                    confirm.hidden = false;
                    confirm.disabled = false;
                }
            };
        } catch (error) {
            customAlert('備份失敗，未開始升級：' + error.message);
        } finally {
            migrationBusy = false;
            renderOwnedControls();
        }
    }

    async function applyOwnedMigration(context, slots, base, plan, result) {
        if (ownedBusy || slotOpBusy || migrationBusy) return;
        const status = $('ownedUpgradeStatus');
        const apply = $('ownedUpgradeApply');
        migrationBusy = true;
        renderOwnedControls();
        apply.disabled = true;
        $('ownedUpgradePreview').inert = true;
        status.textContent = '正在寫入持有清單，接著會逐一寫入存檔…';
        try {
            await withBindingLock(context, () => enqueueOwned(context, async () => {
                const latest = await readOwnedSlots(context);
                if (latest.length !== slots.length || latest.some((slot, index) => slot.id !== slots[index].id
                    || !sameContent(slot.data, slots[index].data, SLOT_FIELDS)
                    || (slot.version && !isSameVersion(slot.version, slots[index].version)))) {
                    throw new Error('存檔已變更，請重新下載備份並預覽。');
                }
                await ownedSlot.runMigration({ store: context.store, base, plan, result, originalSlots: slots, sameRoster,
                    writeSlot: (slot, original) => writeMigrationSlot(context, slot, original) });
            }));
            checkOwnedContext(context);
            status.textContent = '升級完成。';
            apply.textContent = '關閉';
            apply.onclick = () => toggleModal($('ownedUpgradeModal'), false);
        } catch (error) {
            if (context === ownedContext) status.textContent = error.message + ' 請關閉視窗後重新開啟升級。';
        } finally {
            try {
                checkOwnedContext(context);
                if (context.uid) ownedChannel?.postMessage(context.key);
                await changeSlotCore(currentSlot);
            } catch (error) {
                if (context === ownedContext) status.textContent += ' 重新載入存檔失敗：' + error.message;
            }
            migrationBusy = false;
            await refreshOwnedStore();
            if (context === ownedContext && apply.textContent === '關閉') apply.disabled = false;
            renderOwnedControls();
        }
    }

    // 只留下存檔欄位 (去掉雲端的 version / lastUpdated)
    const pickFields = (data) => {
        const out = {};
        SLOT_FIELDS.forEach((field) => { if (data[field] !== undefined) out[field] = data[field]; });
        return out;
    };

    function backupSlotData(data, { local = false } = {}) {
        if (!ownedSlot.isOwned(data) || data.ownedSnapshot) return data;
        if (!local || !ownedContext?.uid) {
            const backup = ownedSlot.withSnapshot(data, ownedContext?.roster);
            if (backup !== data) return backup;
        }
        try {
            return ownedSlot.withSnapshot(data, localOwnedStore?.read());
        } catch (error) {
            console.warn('[BACKUP] 無法加入持有帳號快照', error);
            return data;
        }
    }

    // 讀取備份用的資料：保留畫面上的最新修改，其他存檔從雲端或本機讀取。
    async function readSlotBackup(slot) {
        if (slot === currentSlot) return pickData({ backup: true });
        if (cloudActive()) {
            const { getDoc } = window.firebaseModules;
            const snap = await getDoc(getCloudDocRef(currentUser.uid, slot));
            if (snap.exists()) return backupSlotData(pickFields(snap.data()));
        }
        return backupSlotData(readLocalSlotData(slot), { local: true });
    }

    async function downloadBackup() {
        const choice = await customChoice('要下載哪些存檔？', '💾 下載備份', [
            { value: 'current', label: `只下載目前存檔【${slotLabelOf(currentSlot)}】`, cls: 'btn-green' },
            { value: 'all', label: `下載全部存檔（${slotList.length} 個）`, cls: 'btn-blue' }
        ]);
        if (choice === null) return;
        const context = editContext();
        try {
            await refreshOwnedStore({ render: false });
            if (context !== editContext()) return;
            if (choice === 'current') {
                downloadJson(pickData({ backup: true }), `${state.recordName || '果實分配'}_${dateStamp()}.json`);
            } else {
                const slots = [];
                for (const id of slotList) {
                    slots.push({ name: slotLabelOf(id), data: await readSlotBackup(id) });
                    if (context !== editContext()) return;
                }
                downloadJson({ type: ALL_SLOTS_TYPE, exportedAt: new Date().toISOString(), slots }, `果實分配_全部存檔_${dateStamp()}.json`);
            }
        } catch (error) {
            console.error('[BACKUP] 讀取存檔失敗', error);
            customAlert('下載失敗：無法讀取存檔資料，請檢查網路後再試一次。');
        }
    }

    // 把備份檔裡的一份存檔整理成目前的資料格式
    function normalizeImportedData(d) {
        if (ownedSlot.isOwned(d)) return { ...normalizeData(d), ownedSnapshot: d.ownedSnapshot };
        const data = createDefaultState();
        data.characters = Array.isArray(d.characters) ? d.characters : [];
        data.fruitAssignments = asObject(d.fruitAssignments, {});
        data.bankAssignments = normalizeBank(d.bankAssignments);
        data.fruitCategories = asObject(d.fruitCategories, cloneDefaultFruits());
        data.fruitObtained = asObject(d.fruitObtained, {});
        data.storageCharacters = Array.isArray(d.storageCharacters) ? d.storageCharacters : [];
        data.storageAssignments = asObject(d.storageAssignments, {});
        data.recordName = typeof d.recordName === 'string' ? d.recordName : '';
        data.gachaImports = sanitizeGachaImports(d.gachaImports);
        data.gachaAccount = typeof d.gachaAccount === 'string' ? d.gachaAccount : '';
        for (const key in data.fruitObtained) {
            if (Array.isArray(data.fruitObtained[key])) data.fruitObtained[key] = data.fruitObtained[key].map((v) => !!v);
        }
        return data;
    }

    // 另存成新存檔：新增存檔後切換過去並寫入資料 (存檔名稱沿用資料裡的紀錄名稱；
    // 「存檔 2」這種預設名稱不沿用，讓新存檔照順序編號)
    const isDefaultSlotName = (name) => /^存檔 \d+( \(預設\))?$/.test(name || '');
    // 回傳 createSlot 的結果；'ok' 才代表已新增並寫入資料
    async function importAsNewSlot(data, fallbackName) {
        if (isDefaultSlotName(fallbackName)) fallbackName = '';
        if (ownedSlot.isOwned(data)) {
            const context = ownedContext;
            const outcome = await ensureSaved('另存備份');
            if (outcome === 'cancelled') return outcome;
            return withBindingLock(context, async () => {
                let roster = await enqueueOwned(context, () => readOwnedRoster(context));
                if (!roster.accounts.some(({ id }) => id === data.ownedAccountId)) {
                    const snapshot = ownedSlot.readSnapshot(data);
                    const confirmed = await customConfirm(`目前清單沒有「${snapshot.account.name}」。要用備份裡的快照補建這個帳號與角色嗎？`,
                        '補建持有帳號');
                    if (!confirmed) return 'cancelled';
                    roster = await enqueueOwned(context, async () => {
                        const updated = await context.store.update((latest) => {
                            checkOwnedContext(context);
                            const merged = ownedSlot.restoreSnapshot(O, latest, snapshot);
                            ownedSlot.resolveBinding(data, merged);
                            return merged;
                        });
                        checkOwnedContext(context);
                        context.roster = updated;
                        if (context.uid) ownedChannel?.postMessage(context.key);
                        return updated;
                    });
                }
                const slot = ownedSlot.resolveBinding(pickFields(data), roster);
                return await createBoundSlot(context, { ...slot, recordName: slot.recordName || fallbackName || '' }, outcome)
                    ? 'ok' : 'cancelled';
            });
        }
        const result = await createSlot(`slot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
        if (result !== 'ok') return result;
        applyData({ ...data, recordName: data.recordName || fallbackName || '' });
        commit();
        return 'ok';
    }

    // 載入備份：整段流程占用存檔操作鎖，載入期間不能切換 / 新增 / 刪除存檔
    async function importBackup(d, fileName) {
        if (slotOpBusy || ownedBusy || migrationBusy || blockedByAuth()) return;
        slotOpBusy = true;
        try {
            await importBackupFlow(d, fileName);
        } catch (error) {
            customAlert('載入備份失敗：' + error.message);
        } finally {
            slotOpBusy = false;
            refreshUpgradeButton();
        }
    }

    async function importBackupFlow(d, fileName) {
        const context = editContext();
        // 全部存檔的備份：先選要匯入哪一個
        let picked = [{ name: '', data: normalizeImportedData(d) }];
        if (d.type === ALL_SLOTS_TYPE) {
            const slots = (Array.isArray(d.slots) ? d.slots : []).filter((s) => s && s.data && typeof s.data === 'object');
            if (slots.length === 0) return customAlert('載入失敗：備份檔裡沒有存檔資料。');
            const choices = slots.map((s, i) => ({ value: String(i), label: `📁 ${s.name || `存檔 ${i + 1}`}`, cls: 'btn-blue' }));
            if (slots.length > 1) choices.push({ value: 'all', label: `全部另存成新存檔（${slots.length} 個）`, cls: 'btn-green' });
            const choice = await customChoice(`「${fileName}」裡有 ${slots.length} 個存檔，要載入哪一個？`, '📂 載入備份', choices);
            if (choice === null) return;
            const chosen = choice === 'all' ? slots : [slots[Number(choice)]];
            picked = chosen.map((s) => ({ name: s.name || '', data: normalizeImportedData(s.data) }));
        }

        if (picked.length > 1) {
            let added = 0;
            let result = 'ok';
            for (const { name, data } of picked) {
                result = await importAsNewSlot(data, name);
                if (result !== 'ok') break;
                added++;
            }
            if (added === picked.length) return customAlert(`已新增 ${added} 個存檔。`);
            if (result === 'cancelled') {
                return customAlert(added > 0
                    ? `只新增了 ${added} 個存檔，其餘 ${picked.length - added} 個因為取消而沒有新增。`
                    : '已取消，沒有新增任何存檔。');
            }
            return customAlert(added > 0
                ? `只新增了 ${added} 個存檔，其餘 ${picked.length - added} 個沒有新增（${result === 'list-failed' ? '存檔清單寫入失敗' : '登入狀態變了'}）。再載入一次備份時，請只選還沒新增的存檔。`
                : SLOT_CREATE_FAILED[result]);
        }

        const [{ name, data }] = picked;
        const slotName = slotLabelOf(currentSlot);
        const label = data.recordName || name || fileName;
        const choices = [{ value: 'new', label: '另存成新存檔', cls: 'btn-green' }];
        const sameBinding = ownedSlot.isOwned(state) && data.ownedAccountId === state.ownedAccountId;
        if (!editDisabled() && (sameBinding || (!ownedSlot.isOwned(state) && !ownedSlot.isOwned(data)))) {
            choices.push({ value: 'overwrite', label: `覆蓋目前存檔【${slotName}】`, cls: 'btn-red' });
        }
        const mode = await customChoice(`要怎麼載入「${label}」？`, '📂 載入備份', choices);
        if (mode === null || context !== editContext()) return;

        if (mode === 'new') {
            const result = await importAsNewSlot(data, name);
            if (SLOT_CREATE_FAILED[result]) return customAlert(SLOT_CREATE_FAILED[result]);
            if (result !== 'ok') return;
            return customAlert(`已另存成新存檔：${slotLabelOf(currentSlot)}`);
        }

        // 覆蓋前先驗證引用，再把目前的資料下載成備份。
        if (sameBinding) {
            const accountContext = ownedContext;
            const roster = await enqueueOwned(accountContext, () => readOwnedRoster(accountContext));
            ownedSlot.resolveBinding(data, roster);
        }
        if (context !== editContext() || editDisabled()) return;
        const current = pickData({ backup: true });
        downloadJson(current, `${current.recordName || '果實分配'}_覆蓋前備份_${dateStamp(true)}.json`);
        applyData(sameBinding ? { ...state.legacy, ...activeFields(data) } : data, { keepHistory: true });
        commit();
        customAlert(`已載入「${label}」到【${slotName}】。覆蓋前的資料已下載備份，也可以按「↩️ 復原」改回來。`);
    }

    // 手機分頁：角色／庫存／分配一次顯示一區 (桌機版三區都顯示，由 CSS 決定)
    function bindMobileTabs() {
        const buttons = [...DOM.mobileTabs.querySelectorAll('button')];
        const select = (tab) => {
            document.body.dataset.mtab = tab;
            buttons.forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.mtab === tab)));
        };
        const saved = store.get(MOBILE_TAB_KEY);
        select(buttons.some((btn) => btn.dataset.mtab === saved) ? saved : 'assign');
        buttons.forEach((btn) => {
            btn.onclick = () => {
                // 分頁列已黏在頂端時，回到新分頁的開頭
                const top = document.querySelector('.ms-page > header').getBoundingClientRect().bottom + window.scrollY;
                const stuck = window.scrollY > top;
                select(btn.dataset.mtab);
                store.set(MOBILE_TAB_KEY, btn.dataset.mtab);
                if (stuck) window.scrollTo(0, top);
            };
        });
    }

    function bindBackupEvents() {
        $('loadData').onclick = () => $('loadFile').click();

        $('loadFile').onchange = (e) => {
            const file = e.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = async (evt) => {
                let d;
                try {
                    let result = evt.target.result;
                    if (result.charCodeAt(0) === 0xFEFF) result = result.substr(1);
                    d = JSON.parse(result);
                    if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('格式錯誤');
                } catch (err) {
                    console.error(err);
                    return customAlert('載入失敗：檔案格式錯誤。');
                }
                try {
                    await importBackup(d, file.name);
                } catch (err) {
                    console.error(err);
                    customAlert('載入失敗：檔案格式錯誤。');
                }
            };
            reader.readAsText(file);
            e.target.value = '';
        };

        $('saveData').onclick = downloadBackup;
    }

    function bindHistoryEvents() {
        DOM.undoBtn.onclick = undo;
        DOM.redoBtn.onclick = redo;
        // Ctrl+Z 復原、Ctrl+Y / Ctrl+Shift+Z 重做 (輸入框裡或有視窗開著時不處理)
        document.addEventListener('keydown', (e) => {
            if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
            const tag = e.target.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable) return;
            if (document.querySelector('.modal.show')) return;
            const key = e.key.toLowerCase();
            if (key === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
            else if (key === 'y' || (key === 'z' && e.shiftKey)) { e.preventDefault(); redo(); }
        });
        updateHistoryButtons();
    }

    function bindCharacterEvents() {
        $('addCharacter').onclick = () => {
            if (editDisabled()) return;
            if (ownedSlot.isOwned(state)) return addNewOwned(DOM.newCharacter, 'main');
            const name = DOM.newCharacter.value.trim();
            if (name && !state.characters.includes(name)) {
                state.characters.push(name);
                commit();
                DOM.newCharacter.value = '';
            } else if (state.characters.includes(name)) {
                customAlert('角色已存在');
            }
        };

        DOM.newCharacter.onkeydown = (e) => { if (isEnterKey(e)) $('addCharacter').click(); };

        DOM.modalCharacterSearch.oninput = debounce(() => renderCharacters(DOM.modalCharacterSearch.value), SEARCH_DEBOUNCE_MS);

        $('resetCharacterList').onclick = async () => {
            if (await confirmEdit('重置清單？將清除所有主力角色。')) {
                state.characters = [];
                state.fruitAssignments = {};
                state.fruitObtained = {};
                commit();
            }
        };
    }

    function bindFruitEvents() {
        $('addFruit').onclick = () => {
            if (editDisabled()) return;
            const name = $('newFruitName').value.trim();
            const cat = $('newFruitCategory').value;
            if (!name) return customAlert('請輸入名稱');
            if (getAllFruits().includes(name)) return customAlert('果實已存在');
            const target = cat === '加擊類' ? ATTACK_CATEGORIES[0] : OTHER_CATEGORY;
            if (!state.fruitCategories[target]) state.fruitCategories[target] = [];
            state.fruitCategories[target].push(name);
            commit();
            $('newFruitName').value = '';
        };

        $('newFruitName').onkeydown = (e) => { if (isEnterKey(e)) $('addFruit').click(); };

        $('deleteFruitBtn').onclick = () => {
            if (editDisabled()) return;
            DOM.deleteFruitSelect.innerHTML = '<option value="">請選擇果實</option>';
            getAllFruits().forEach((f) => addOption(DOM.deleteFruitSelect, f, f));
            toggleModal(DOM.deleteFruitModal, true);
        };

        $('confirmDeleteFruit').onclick = async () => {
            const name = DOM.deleteFruitSelect.value;
            if (!name) return;
            if (await confirmEdit(`確定刪除「${name}」？`)) {
                const clearName = (f) => (f === name ? '' : f);
                Object.keys(state.fruitCategories).forEach((k) => {
                    state.fruitCategories[k] = state.fruitCategories[k].filter((f) => f !== name);
                });
                state.bankAssignments = state.bankAssignments.map(clearName);
                // 主力角色：清空分配的同時取消「已獲得」，避免之後重新分配時直接顯示為已獲得
                Object.keys(state.fruitAssignments).forEach((c) => {
                    const obtained = state.fruitObtained[c];
                    state.fruitAssignments[c] = (state.fruitAssignments[c] || []).map((f, i) => {
                        if (f !== name) return f;
                        if (obtained) obtained[i] = false;
                        return '';
                    });
                });
                Object.keys(state.storageAssignments).forEach((c) => {
                    state.storageAssignments[c] = (state.storageAssignments[c] || []).map(clearName);
                });
                commit();
                toggleModal(DOM.deleteFruitModal, false);
            }
        };
    }

    function bindBankAndStorageEvents() {
        $('resetBank').onclick = async () => {
            if (await confirmEdit(`確定重置所有 ${BANK_SLOTS} 個鳥籠的果實種類？`)) {
                state.bankAssignments = Array(BANK_SLOTS).fill('');
                commit();
            }
        };

        DOM.addStorageCharBtn.onclick = () => {
            if (editDisabled()) return;
            if (ownedSlot.isOwned(state)) return addNewOwned(DOM.newStorageChar, 'storage');
            const name = DOM.newStorageChar.value.trim();
            if (name && !state.storageCharacters.includes(name)) {
                state.storageCharacters.push(name);
                if (!state.storageAssignments[name]) state.storageAssignments[name] = Array(FRUITS_PER_CHAR).fill('');
                commit();
                DOM.newStorageChar.value = '';
            } else if (state.storageCharacters.includes(name)) {
                customAlert('倉庫角色已存在');
            }
        };

        DOM.newStorageChar.onkeydown = (e) => { if (isEnterKey(e)) DOM.addStorageCharBtn.click(); };

        DOM.searchStorageChar.oninput = debounce(renderStorageTable, SEARCH_DEBOUNCE_MS);
    }

    function bindAssignmentEvents() {
        const refreshTable = () => { renderTable(); updatePresetCharacterSelect(); };
        DOM.searchInput.oninput = debounce(refreshTable, SEARCH_DEBOUNCE_MS);
        DOM.filterModeCheckbox.onchange = () => renderTable();
        DOM.hideCompletedCheckbox.onchange = refreshTable;

        // 顯示果實 4：兩個勾選框同步
        applyShowFourth(store.get(SHOW_FOURTH_KEY) === '1');
        [DOM.showFourthMain, DOM.showFourthStorage].forEach((box) => {
            box.onchange = () => {
                applyShowFourth(box.checked);
                store.set(SHOW_FOURTH_KEY, box.checked ? '1' : '0');
            };
        });
        DOM.sortCharacterBy.onchange = () => {
            refreshTable();
            if (DOM.sortCharacterBy.value === 'gacha_date_desc') refreshOwnedDates();
        };

        // 快速分配組合
        PRESETS.forEach(({ btnId, fruits: targets, tag }) => {
            $(btnId).onclick = () => {
                if (editDisabled()) return;
                let char = DOM.presetCharacterSelect.value;
                if (!char) return customAlert('請先選擇角色');

                const all = getAllFruits();
                const missing = targets.filter((t) => !all.includes(t));
                if (missing.length > 0) return customAlert(`果實清單中無此果實：${missing.join(', ')}`);

                // 名稱加上 (或換成) 這個組合的註記：虹夏 → 虹夏(同族)、虹夏(同族) → 虹夏(戰型)
                const result = ownedSlot.isOwned(state) ? { name: char } : tagCharacter(char, tag);
                const { notice } = result;
                char = result.name;

                state.fruitAssignments[char] = Array.from({ length: FRUITS_PER_CHAR }, (_, i) => targets[i] || '');
                state.fruitObtained[char] = Array(FRUITS_PER_CHAR).fill(false);
                commit();
                DOM.presetCharacterSelect.value = char;
                if (ownedSlot.isOwned(state) && ownedUnits.has(char)) editOwnedTags([{ name: char, tag }]);
                if (notice) customAlert(notice);
            };
        });

        $('autoTagCharacters').onclick = autoTagAllCharacters;

        $('resetPresetCharacter').onclick = async () => {
            const char = DOM.presetCharacterSelect.value;
            if (!char) return customAlert('請先選擇角色');
            if (await confirmEdit(`重置「${characterLabel(char)}」的分配？`)) {
                state.fruitAssignments[char] = [];
                state.fruitObtained[char] = [];
                const { name, notice } = ownedSlot.isOwned(state) ? { name: char } : tagCharacter(char, '');
                commit();
                DOM.presetCharacterSelect.value = name;
                if (ownedSlot.isOwned(state) && ownedUnits.has(char)) editOwnedTags([{ name: char, tag: '' }]);
                if (notice) customAlert(notice);
            }
        };

        $('resetAssignments').onclick = async () => {
            if (await confirmEdit('重置所有主力角色分配？')) {
                state.fruitAssignments = {};
                state.fruitObtained = {};
                commit();
            }
        };
    }

    function bindResetAllEvent() {
        $('resetAllData').onclick = async () => {
            if (editDisabled() || blockedByAuth()) return;
            const slotName = getSelectedSlotText();
            if (!(await confirmEdit(`⚠️ 確定要初始化【${slotName}】的所有資料嗎？此動作無法復原。`))) return;

            if (ownedSlot.isOwned(state)) {
                applyData({ ...activeFields(createDefaultState()), ...state.legacy, ...ownedSlot.empty(state.ownedAccountId) });
                commit();
                return customAlert(`已重置【${slotName}】，持有帳號仍綁定此存檔。`);
            }

            // 清除本地儲存 (僅清除當前槽位) 與記憶體資料
            clearLocalSlotData(currentSlot);
            clearMemoryData();

            // 清除該槽位的名稱快取
            const cache = getSlotNameCache();
            delete cache[currentSlot];
            setSlotNameCache(cache);
            renderSlotOptions();

            // 雲端模式：以空資料覆蓋雲端文件
            let cloudFailed = false;
            if (isCloudMode && currentUser && db) {
                // 清空前未存的修改作廢：取消排定的儲存、刪掉草稿，等進行中的儲存結束後再以空資料覆蓋雲端
                discardUnsaved();
                if (savePromise) await waitForSave(savePromise);
                try {
                    const result = await writeToCloud({ recordAttempts: false });
                    if (!result.conflict) commitWriteResult(result);
                    if (result.conflict) {
                        // 其他裝置剛改過：不清空雲端，改為載入最新資料讓使用者確認
                        return handleSaveConflict(result, {
                            backup: false,
                            message: `${CONFLICT_PREFIX}已重新載入最新資料，雲端資料沒有被清空。請確認內容後，如仍要初始化請再操作一次。`
                        });
                    }
                    updateCloudStatus('online', `雲端資料已清空 (${slotName})`);
                } catch (e) {
                    console.error('[CLOUD] 清空雲端資料失敗', e);
                    updateCloudStatus('offline', '雲端清空失敗');
                    cloudFailed = true;
                }
            }
            renderAll();
            customAlert(cloudFailed
                ? `已重置本機的【${slotName}】，但雲端資料清空失敗，請檢查網路後再試一次。`
                : `已重置【${slotName}】。`);
        };
    }

    // ---- 角色名稱顯示：設定各工具共用 (NAME_MODE_KEY)，選單要名冊讀到才出現 ----
    const nameModeSelect = $('nameModeSelect');
    // 設定是跨工具的純字串，不經過本工具的存檔
    const readRawSetting = (key) => window.localStorage.getItem(key);

    // 只改畫面上的角色名稱文字，不重畫、不碰資料與存檔
    function refreshNames() {
        document.querySelectorAll([
            '#fruitTableBody td:first-child', '#storageTableBody td:first-child', '#characterList span',
            '#presetCharacter option', '#transferTargetSelect option', '#pullSourceSelect option',
            '#transferSourceMessage', '#pullFruitMessage'
        ].join(',')).forEach((el) => {
            const paint = namePainters.get(el);
            if (paint) paint();
        });
        // 匯入視窗開著時 (別的分頁改了設定)：重畫清單，選到一半的處理方式記在 gachaImport 裡
        if (DOM.gachaImportModal.classList.contains('show') && DOM.gachaImportList.querySelector('.gi-name')) renderGachaImport();
    }

    async function loadNameDisplay() {
        // pools.js / display.js 沒載入、是舊版，或 index.html 是舊版：不出現選單
        if (!nameDisplay || !nameModeSelect || nameDisplay.modes.length === 0) return;
        try {
            const res = await fetch(CHARACTER_ROSTER_URL, { cache: 'no-cache' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            characterRoster = await res.json();
            nameDisplay.setRoster(characterRoster);
        } catch (e) {
            console.warn('[NAMES] 讀不到角色名冊，照原名顯示', e);
            return;
        }
        nameDisplay.readMode(readRawSetting);
        nameModeSelect.replaceChildren(...nameDisplay.modes.map((m) => new Option(m.label, m.value)));
        nameModeSelect.value = nameDisplay.getMode();
        $('nameModeGroup').hidden = false;
        refreshNames();
    }

    function bindNameDisplay() {
        if (!nameDisplay || !nameModeSelect) return;
        nameModeSelect.addEventListener('change', () => {
            nameDisplay.setMode(nameModeSelect.value);
            // 選 base 也要寫入；存不了就只在這次開啟期間有效
            try { window.localStorage.setItem(nameDisplay.modeKey, nameDisplay.getMode()); } catch (e) { /* 無法使用儲存空間 */ }
            refreshNames();
        });
        // 別的分頁 (含其他工具) 改了設定
        window.addEventListener('storage', (e) => {
            if (!nameDisplay.hasRoster() || (e.key !== null && e.key !== nameDisplay.modeKey)) return;
            if (!nameDisplay.readMode(readRawSetting)) return;
            nameModeSelect.value = nameDisplay.getMode();
            refreshNames();
        });
    }

    function bindEvents() {
        bindLifecycleEvents();
        bindSlotEvents();
        bindModalEvents();
        bindTabEvents();
        bindMobileTabs();
        bindBackupEvents();
        bindHistoryEvents();
        bindCharacterEvents();
        bindFruitEvents();
        bindBankAndStorageEvents();
        bindAssignmentEvents();
        bindResetAllEvent();
        bindGachaImportEvents();
        bindNameDisplay();
        $('ownedUpgradeBtn').onclick = openOwnedMigration;
        window.addEventListener('focus', () => refreshOwnedStore());
        window.addEventListener('storage', ({ key }) => {
            if (key === O?.LOCAL_KEY && !ownedContext?.uid) refreshOwnedStore();
            if (!currentUser && key?.startsWith('ms.fruit.') && key.endsWith(OWNED_SLOT_KEY)) {
                if (slotOpBusy || migrationBusy) return;
                ownedSlot.reloadLocalSlot(key, 'ms.fruit.' + getLocalKey(OWNED_SLOT_KEY), hasUnsaved(), {
                    reload() {
                        slotEpoch++;
                        closeSlotModals();
                        loadFromLocalStorage();
                        renderAll();
                    },
                    warn() {
                        if (localSlotChanged) return;
                        localSlotChanged = true;
                        ownedStorageError = '其他分頁已更新存檔，這個分頁仍保留未儲存的修改。請先下載備份。';
                        renderOwnedControls();
                        customAlert(ownedStorageError);
                    }
                });
                refreshUpgradeButton();
            }
        });
        if (ownedChannel) ownedChannel.onmessage = ({ data }) => {
            if (ownedContext?.uid && ownedContext.key === data) refreshOwnedStore();
        };
    }


    // 懸浮工具箱：由共用的 MSShared.loadToolboxMenu 動態載入工具箱 tools.js 後重建連結。
    // shared.js 沒載入或 tools.js 讀不到時，維持 index.html 裡的連結
    function loadToolboxMenu() {
        if (window.MSShared && window.MSShared.loadToolboxMenu) {
            window.MSShared.loadToolboxMenu(THIS_TOOL_ID);
        } else {
            console.warn('[TOOLBOX] 共用 shared.js 沒載入，使用內建連結');
        }
    }


    // =====================================================
    // 啟動
    // =====================================================
    bindEvents();
    loadToolboxMenu();
    initApp();
    loadNameDisplay();
});
