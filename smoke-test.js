const fs = require('fs');
const { execSync } = require('child_process');
const vm = require('vm');

function comparisonBank() {
    const curious = JSON.parse(fs.readFileSync('curious-together-questions.json', 'utf8'));
    const experience = JSON.parse(fs.readFileSync('never-have-i-ever-questions.json', 'utf8'));
    const sexual = JSON.parse(fs.readFileSync('compare-first-questions.json', 'utf8')).sexual;
    if (Array.isArray(experience.items)) {
        const types = ['experience-lighthearted', 'experience-original', 'experience-added', 'experience'];
        const split = Object.fromEntries(types.map(type => [type, []]));
        for (const question of experience.items) {
            const type = question.id.startsWith('experience-gap-') ? 'experience-added'
                : types.find(candidate => question.id.startsWith(`${candidate}-`));
            if (!type) throw new Error(`Unknown Never Have I Ever question ID: ${question.id}`);
            split[type].push(question);
        }
        return { ...curious, sexual, ...split };
    }
    return { ...curious, ...experience, sexual };
}

function fetchComparisonBank(url) {
    const file = url.split('?')[0];
    if (!['curious-together-questions.json', 'never-have-i-ever-questions.json', 'compare-first-questions.json'].includes(file)) {
        throw new Error(`Unexpected comparison bank request: ${url}`);
    }
    return Promise.resolve({ ok: true, json: async () => JSON.parse(fs.readFileSync(file, 'utf8')) });
}

let failures = 0;
const pendingChecks = [];
function check(label, fn) {
    try {
        const result = fn();
        if (result && typeof result.then === 'function') {
            pendingChecks.push(result.then(
                () => console.log('PASS:', label),
                error => { failures++; console.error('FAIL:', label, '-', error.message); }
            ));
        } else {
            console.log('PASS:', label);
        }
    }
    catch (e) { failures++; console.error('FAIL:', label, '-', e.message); }
}

const html = fs.readFileSync('index.html', 'utf8');
check('Simple play describes every game mode', () => {
    const chooser = html.match(/<div class="modal-overlay hidden" id="simplePlayModal">([\s\S]*?)<\/section>/)?.[1];
    for (const [value, name, description] of [
        ['conversation', 'Conversation cards', 'Take turns answering random questions'],
        ['guess-me', 'You Get Me', "Predict each other's answers"],
        ['curious', 'Curious Together', "Answer privately about what you're open to"],
        ['experience', 'Never Have I Ever', 'Choose categories and compare experiences from before your relationship']
    ]) {
        if (!chooser?.includes(`value="${value}"`) || !chooser.includes(`<strong>${name}</strong>`) || !chooser.includes(description)) {
            throw new Error(`Missing description for ${name}`);
        }
    }
});
check('Simple play creates a private room and routes all four games', async () => {
    const source = fs.readFileSync('js/app-logic.js', 'utf8');
    const start = source.indexOf('const simplePlayNames =');
    const end = source.indexOf('\nfunction openNewGameFlow()', start);
    if (start < 0 || end < 0) throw new Error('Simple play functions not found');
    class Node {
        constructor() {
            this.children = [];
            this.dataset = {};
            this.textContent = '';
            this.disabled = false;
            this.value = '';
            this.checked = false;
            const classes = new Set(['hidden']);
            this.classList = {
                contains: value => classes.has(value),
                add: value => classes.add(value),
                remove: value => classes.delete(value),
                toggle: (value, state) => state ? classes.add(value) : classes.delete(value)
            };
        }
        append(...nodes) { this.children.push(...nodes); }
        appendChild(node) { this.children.push(node); return node; }
        replaceChildren(...nodes) { this.children = nodes; }
        querySelectorAll() { return this.children.flatMap(node => node.type === 'checkbox' ? [node] : node.querySelectorAll ? node.querySelectorAll() : []); }
        focus() {}
    }
    const elements = Object.fromEntries([
        'simpleRoomModal', 'simpleRoomContent', 'simpleRoomStatus', 'simplePlayModal',
        'simplePlayStatus', 'simplePlayContinueBtn', 'roundBuilderModal',
        'simpleJoinModal', 'simpleJoinStatus', 'simpleJoinRequestBtn', 'simpleRoomCode',
        'simpleSetupModal', 'simpleSetupTitle', 'simpleSetupStatus', 'simpleQuestionCount', 'simpleVibe',
        'simpleComparisonSet', 'simpleConversationCategories', 'simpleVibeGroup', 'simpleComparisonGroup',
        'simpleExperienceCategories', 'simpleSetupContinueBtn', 'simpleConversationTopics', 'simpleTopicsList'
    ].map(id => [id, new Node()]));
    for (const value of ['spark', 'heat', 'closer', 'together', 'afterhours']) {
        const node = new Node(); node.type = 'checkbox'; node.value = value;
        elements.simpleConversationCategories.appendChild(node);
    }
    let game = 'conversation';
    const events = [];
    const context = vm.createContext({
        console, confirm: () => false, navigator: { clipboard: { writeText: async value => events.push(['copy', value]) } },
        localStorage: { setItem() {} }, EXPLICIT_AGE_CONFIRMATION_KEY: 'age',
        window: { roomRef: null, currentRoomCode: null, currentRoomRole: null,
            openCompareFirstSetup: (value, settings) => events.push(['compare', value, settings]),
            getExperienceCategories: () => [['lighthearted', 'Lighthearted'], ['sexual', 'Sexual experiences']] },
        document: {
            body: { dataset: { pack: 'old-pack' } },
            getElementById: id => elements[id] || null,
            querySelector: () => ({ value: game }),
            querySelectorAll: selector => elements[selector.match(/^#(\w+)/)[1]].querySelectorAll().filter(input => input.checked),
            createElement: () => new Node(),
            createTextNode: value => Object.assign(new Node(), { textContent: value })
        },
        partnerConnected: false, currentRoomGameModeLoaded: false, favoritesOnly: true, browseMode: true,
        roomPresence: {}, pendingJoinRequests: {},
        roomExplicitConsent: {}, isRoomExplicitAllowed: () => false,
        setExplicitConsent: async value => events.push(['consent', value]),
        hasExplicitAgeConfirmation: () => true, loadExplicitCards: async () => true,
        getRoundTopics: modules => modules.map(module => `${module}::${module}-topic`),
        getCardsForRoundSelection: () => Array(100),
        setModalOpen: (node, open) => node?.classList[open ? 'remove' : 'add']('hidden'),
        createJoinRequestsSection: () => Object.assign(new Node(), { textContent: 'approval controls' }),
        createRoom: async () => {
            events.push(['create']);
            context.window.roomRef = { update: async value => events.push(['adult', value.adultRoom, value.afterHoursRequested]) };
            context.window.currentRoomCode = 'room-code';
            context.window.currentRoomRole = 'host';
        },
        requestRoomAccess: async code => {
            if (code !== 'valid-code') throw new Error('Invalid code');
            context.window.currentRoomRole = 'requesting';
        },
        applyRoundSelection: async (...args) => { events.push(['round', ...args]); return true; },
        openGuessMeSetup: settings => events.push(['guess', settings]),
        showToast: message => events.push(['toast', message])
    });
    vm.runInContext(source.slice(start, end), context);
    await context.continueSimplePlay();
    if (events.some(event => event[0] === 'create')) throw new Error('room created before customization');
    elements.simpleQuestionCount.value = '12';
    elements.simpleConversationCategories.children[1].checked = false;
    await context.updateSimpleConversationPillars({ target: elements.simpleConversationCategories.children[1] });
    await context.saveSimpleSetup();
    if (events.filter(event => event[0] === 'create').length !== 1
        || elements.simpleRoomModal.classList.contains('hidden')
        || !elements.simpleRoomContent.children.some(node => node.textContent === 'approval controls')
        || elements.simpleRoomContent.children.some(node => node.textContent.startsWith('Continue to'))) {
        throw new Error('room creation or waiting screen failed');
    }
    context.partnerConnected = true;
    context.currentRoomGameModeLoaded = true;
    context.pendingJoinRequests = { guest: { status: 'approved' } };
    context.roomPresence = { partner: { online: true } };
    await context.maybeStartInitialSimpleGame();
    const round = events.find(event => event[0] === 'round');
    if (!round || round[1].modules.join(',') !== 'spark,closer,together'
        || round[1].topics.join(',') !== 'spark::spark-topic,closer::closer-topic,together::together-topic' || !round[1].questions || round[1].activities || round[1].multipleChoice
        || round[2] !== 12 || context.favoritesOnly || context.browseMode || context.document.body.dataset.pack) {
        throw new Error('random conversation inherited filters or used the wrong selection');
    }
    for (const [choice, eventName, argument] of [
        ['guess-me', 'guess', undefined], ['curious', 'compare', false], ['experience', 'compare', true]
    ]) {
        game = choice;
        await context.continueSimplePlay();
        elements.simpleQuestionCount.value = '10';
        if (choice === 'guess-me') elements.simpleVibe.value = 'deep';
        await context.saveSimpleSetup();
        const button = elements.simpleRoomContent.children.find(node => node.textContent.startsWith('Continue to'));
        if (!button) throw new Error(`${choice} did not enter the connected room screen`);
        await button.onclick();
        if (!events.some(event => event[0] === eventName && (eventName === 'guess' || event[1] === argument))) throw new Error(`${choice} did not open its existing setup`);
        const event = events.findLast(entry => entry[0] === eventName);
        const settings = eventName === 'guess' ? event[1] : event[2];
        if (settings?.count !== 10 || (choice === 'guess-me' && settings.vibe !== 'deep')
            || (choice === 'experience' && settings.categories.join(',') !== 'lighthearted')
            || (choice === 'curious' && settings.questionSet !== 'relationship-v2')) {
            throw new Error(`${choice} did not preserve the chosen settings`);
        }
    }
    if (events.filter(event => event[0] === 'create').length !== 1) throw new Error('existing room was not reused');
    context.partnerConnected = false;
    game = 'experience';
    await context.continueSimplePlay();
    elements.simpleExperienceCategories.querySelectorAll().find(node => node.value === 'sexual').checked = true;
    const writesBefore = events.length;
    await context.saveSimpleSetup();
    if (!elements.simpleSetupStatus.textContent.includes('18 or older') || events.length !== writesBefore) {
        throw new Error('adult room was saved without host confirmation');
    }
    context.confirm = () => true;
    await context.saveSimpleSetup();
    if (!events.some(event => event[0] === 'adult' && event[1] === true)) throw new Error('adult room flag was not saved');
    game = 'conversation';
    await context.continueSimplePlay();
    const afterHours = elements.simpleConversationCategories.children.find(node => node.value === 'afterhours');
    afterHours.checked = true;
    await context.updateSimpleConversationPillars({ target: afterHours });
    const consentCount = events.filter(event => event[0] === 'consent').length;
    await context.saveSimpleSetup();
    if (events.filter(event => event[0] === 'consent').length !== consentCount + 1
        || !events.some(event => event[0] === 'adult' && event[1] === true && event[2] === true)
        || events.at(-1)[0] !== 'consent' || events.at(-1)[1] !== true) {
        throw new Error('existing room did not allow the creator’s selected After Hours questions');
    }
    context.window.roomRef = null;
    context.window.currentRoomRole = null;
    await context.continueSimplePlay();
    afterHours.checked = true;
    await context.updateSimpleConversationPillars({ target: afterHours });
    await context.saveSimpleSetup();
    if (events.filter(event => event[0] === 'create').length !== 2 || events.at(-1)[0] !== 'consent'
        || events.at(-1)[1] !== true) throw new Error('new room did not allow the creator’s selected After Hours questions');
    context.window.roomRef = null;
    context.window.currentRoomRole = null;
    elements.simpleRoomCode.value = 'bad-code';
    await context.joinSimpleRoom();
    if (!elements.simpleJoinStatus.textContent.includes('Invalid code')) throw new Error('join failure was hidden');
    elements.simpleRoomCode.value = 'valid-code';
    await context.joinSimpleRoom();
    if (context.window.currentRoomRole !== 'requesting' || !elements.simpleJoinModal.classList.contains('hidden')) {
        throw new Error('partner join request did not enter the existing approval flow');
    }
});

check('Simple play starts each initial game once after approval and presence', async () => {
    const source = fs.readFileSync('js/app-logic.js', 'utf8');
    const start = source.indexOf('async function maybeStartInitialSimpleGame(');
    const end = source.indexOf('\nfunction renderSimpleTopics(', start);
    const events = [];
    const status = { textContent: '' };
    const setup = { classList: { contains: () => true } };
    let release;
    let fail = false;
    const context = vm.createContext({
        console, pendingSimplePlay: null, simpleRoomLoadError: null,
        window: { currentRoomRole: 'host', roomRef: {}, currentRoomCode: 'room',
            startSimpleComparison: async (experience, settings) => {
                events.push([experience ? 'experience' : 'curious', settings]);
                if (fail) throw new Error('Insufficient fresh questions');
                return true;
            } },
        partnerConnected: true, currentRoomGameModeLoaded: true, roomPresence: {}, pendingJoinRequests: {},
        document: { getElementById: id => id === 'simpleRoomStatus' ? status : id === 'simpleSetupModal' ? setup : null },
        isRoomExplicitAllowed: () => context.allowed,
        allowed: false,
        setModalOpen() {}, renderSimpleRoom() {}, showToast: message => events.push(['toast', message]),
        openSelectedSimpleGame: async (game, settings) => {
            events.push([game, settings]);
            if (release) await new Promise(resolve => { release = resolve; });
            return true;
        },
        confirmRoomSwitch: async () => true,
        startGuessMeInRoom: async settings => events.push(['guess-me', settings]),
        showGuessMeView: () => events.push(['lobby'])
    });
    vm.runInContext(source.slice(start, end), context);
    const arm = (game, settings) => { context.pendingSimplePlay = { game, settings, roomCode: 'room', autoStart: true }; };
    arm('conversation', { count: 8, categories: ['afterhours'], topics: ['chosen'] });
    await context.maybeStartInitialSimpleGame();
    context.pendingJoinRequests = { guest: { status: 'pending' } };
    context.roomPresence = { partner: { online: true } };
    await context.maybeStartInitialSimpleGame();
    context.pendingJoinRequests.guest.status = 'approved';
    await context.maybeStartInitialSimpleGame();
    if (events.length) throw new Error('started before approval, presence, or After Hours consent');
    context.allowed = true;
    release = true;
    const first = context.maybeStartInitialSimpleGame();
    await context.maybeStartInitialSimpleGame();
    if (events.filter(event => event[0] === 'conversation').length !== 1) throw new Error('duplicate start');
    release();
    await first;
    if (context.pendingSimplePlay !== null) throw new Error('completed initial start remained pending');
    for (const [game, settings] of [
        ['guess-me', { count: 7, vibe: 'deep' }],
        ['curious', { count: 8, questionSet: 'relationship-v2' }],
        ['experience', { count: 9, categories: ['travel'] }]
    ]) {
        arm(game, settings);
        await context.maybeStartInitialSimpleGame();
        const event = events.findLast(entry => entry[0] === game);
        if (!event || (game === 'guess-me' ? event[1].length !== 7 || event[1].vibe !== 'deep' : event[1] !== settings)
            || context.pendingSimplePlay !== null) throw new Error(`${game}: initial settings were not started`);
    }
    arm('curious', { count: 100, questionSet: 'relationship-v2' });
    fail = true;
    await context.maybeStartInitialSimpleGame();
    const count = events.filter(event => event[0] === 'curious').length;
    await context.maybeStartInitialSimpleGame();
    if (!status.textContent.includes('Insufficient fresh questions') || events.filter(event => event[0] === 'curious').length !== count) {
        throw new Error('failed start was hidden or retried repeatedly');
    }
    fail = false;
    await context.maybeStartInitialSimpleGame(true);
    if (context.pendingSimplePlay !== null) throw new Error('manual retry failed');
});

check('Adult room join combines age and After Hours confirmation', async () => {
    const source = fs.readFileSync('js/app-logic.js', 'utf8');
    const start = source.indexOf('async function requestRoomAccess(');
    const end = source.indexOf('\n\nconst simplePlayNames', start);
    const writes = [];
    let confirmed = false;
    let adultRoom = true;
    let afterHours = false;
    let partnerSeat = null;
    let listener = null;
    let uid = 'guest';
    const confirmations = [];
    const permissions = [];
    const ages = [];
    const room = { child: path => ({
        once: async () => ({ val: () => path === 'members/host' ? 'host' : path === 'members/partner' ? partnerSeat : path === 'adultRoom' ? adultRoom : path === 'afterHoursRequested' ? afterHours : null }),
        set: async value => writes.push(value),
        on: (event, handler) => { listener = handler; }
    }) };
    const context = vm.createContext({
        window: { db: { ref: () => room }, firebase: { auth: () => ({ currentUser: { uid } }) }, roomRef: null },
        localStorage: { setItem: (key, value) => ages.push([key, value]) }, EXPLICIT_AGE_CONFIRMATION_KEY: 'age',
        confirm: message => { confirmations.push(message); return confirmed; },
        promptRoomIdentity: async () => ({ name: 'Guest', icon: '⭐' }),
        savePlayerIdentity: () => {}, detachRoomAccessListeners: () => {}, updatePrivateShareUi: () => {},
        setPairStatus: () => {}, showJoinWaitBanner: () => {}, renderPairManagement: () => {},
        pendingJoinRequestRef: null, currentCard: null, joinRequestListener: null,
        connectToRoom: () => {}, setExplicitConsent: async value => permissions.push(value),
        document: { getElementById: () => null }, showToast: () => {}, console
    });
    vm.runInContext(source.slice(start, end), context);
    try {
        await context.requestRoomAccess('abcdefghijklmnopqrstuv');
        throw new Error('declined confirmation was accepted');
    } catch (error) {
        if (!error.message.includes('18 or older')) throw error;
    }
    if (writes.length) throw new Error('request written without confirmation');
    confirmed = true;
    await context.requestRoomAccess('abcdefghijklmnopqrstuv');
    if (writes.length !== 1 || writes[0].ageConfirmed !== true) throw new Error('confirmed join request was not recorded');
    afterHours = true;
    confirmed = false;
    try {
        await context.requestRoomAccess('abcdefghijklmnopqrstuv');
        throw new Error('declined After Hours confirmation was accepted');
    } catch (error) {
        if (!error.message.includes('allow After Hours')) throw error;
    }
    if (writes.length !== 1 || permissions.length || ages.length !== 1) throw new Error('declined confirmation changed room permission');
    confirmed = true;
    const before = confirmations.length;
    await context.requestRoomAccess('abcdefghijklmnopqrstuv');
    if (confirmations.length !== before + 1 || !confirmations.at(-1).includes('18 or older')
        || !confirmations.at(-1).includes('allow After Hours')) throw new Error('age and After Hours were not confirmed together');
    partnerSeat = 'guest';
    listener({ val: () => ({ status: 'approved' }) });
    await new Promise(resolve => setImmediate(resolve));
    if (permissions.length !== 1 || permissions[0] !== true || writes.at(-1).ageConfirmed !== true) {
        throw new Error('combined confirmation was not applied on approval');
    }
    await context.requestRoomAccess('abcdefghijklmnopqrstuv');
    if (permissions.at(-1) !== true) throw new Error('accepted After Hours choice was not applied on rejoining');
    uid = 'host';
    const confirmationCount = confirmations.length;
    const permissionCount = permissions.length;
    await context.requestRoomAccess('abcdefghijklmnopqrstuv');
    if (confirmations.length !== confirmationCount || permissions.length !== permissionCount) {
        throw new Error('host rejoining was asked again or had a previous choice overwritten');
    }
    uid = 'guest';
    adultRoom = false;
    afterHours = false;
    partnerSeat = null;
    await context.requestRoomAccess('abcdefghijklmnopqrstuv');
    if (confirmations.length !== confirmationCount || permissions.length !== permissionCount || writes.at(-1).ageConfirmed !== undefined) {
        throw new Error('ordinary room entry requested adult confirmation or changed permission');
    }
});

check('Room identity form collects a name and supports cancellation', async () => {
    const source = fs.readFileSync('js/app-logic.js', 'utf8');
    const start = source.indexOf('function promptRoomIdentity(');
    const end = source.indexOf('\nasync function createRoom', start);
    const nodes = Object.fromEntries(['roomIdentityModal', 'roomIdentityForm', 'roomIdentityName', 'roomIdentityIcon', 'roomIdentityGender',
        'roomIdentitySubmit', 'roomIdentityCancel', 'roomIdentityError'].map(id => [id, {
        value: '', checked: true, classList: { toggle(name, hidden) { this.hidden = hidden; } },
        addEventListener() {}, removeEventListener() {}, focus() {}
    }]));
    const context = vm.createContext({
        document: { getElementById: id => nodes[id] },
        playerNames: { host: { name: 'Host', icon: '⭐', gender: 'female' }, partner: { name: 'Guest', icon: '⭐' } },
        PLAYER_ICONS: ['⭐'], PLAYER_ONE_NAME_KEY: 'one', PLAYER_TWO_NAME_KEY: 'two',
        GENDER_OPTIONS: ['male', 'female'],
        localStorage: { getItem: () => 'Guest' }, setModalOpen() {}
    });
    vm.runInContext(source.slice(start, end), context);
    const pending = context.promptRoomIdentity('partner');
    nodes.roomIdentityGender.value = 'male';
    nodes.roomIdentityForm.onsubmit({ preventDefault() {} });
    const identity = await pending;
    if (identity.name !== 'Guest' || identity.gender !== 'male') throw new Error('identity or gender was not returned');
    const standard = context.promptRoomIdentity('host');
    nodes.roomIdentityCancel.onclick();
    if (await standard !== null) throw new Error('cancel did not abort room entry');
});

check('optional player genders filter targeted questions without changing prompts', () => {
    const storage = { getItem: () => null, setItem() {}, removeItem() {} };
    const context = vm.createContext({
        window: { localStorage: storage, sessionStorage: storage, currentRoomRole: null },
        localStorage: storage, sessionStorage: storage,
        document: { body: { dataset: {} }, getElementById: () => null, querySelectorAll: () => [] },
        console
    });
    vm.runInContext(fs.readFileSync('js/app-state.js', 'utf8'), context);
    vm.runInContext(fs.readFileSync('js/app-logic.js', 'utf8'), context);
    vm.runInContext(`
        playerNames.host.gender = 'female';
        playerNames.partner.gender = 'female';
        activePillars = [];
        masterDatabase = [
            { id: 'blow-job', module: 'explicit', pillar: 'afterhours', category: 'Blowjobs', prompt: 'How do you feel about blowjobs?', promptStyle: 'question', targetGender: 'male' },
            { id: 'oral', module: 'explicit', pillar: 'afterhours', category: 'Eating Out', prompt: 'How do you feel about eating out?', promptStyle: 'question', targetGender: 'female' },
            { id: 'clit', module: 'explicit', pillar: 'afterhours', category: 'Toys', prompt: 'Do you want a toy on your clit?', promptStyle: 'question', targetGender: 'female' },
            { id: 'neutral', module: 'life', pillar: 'closer', category: 'Trust', prompt: 'What helps you feel close?', promptStyle: 'question' },
            { id: 'mixed', module: 'explicit', pillar: 'afterhours', category: 'Dirty Talk', prompt: 'Do you like cock or cunt?', promptStyle: 'question', targetGender: 'any' }
        ];
    `, context);
    const ids = context.getFilteredCards().map(card => card.id).sort().join(',');
    if (ids !== 'clit,mixed,neutral,oral') throw new Error(`female players received unsuitable questions: ${ids}`);
    const source = vm.runInContext("masterDatabase.find(card => card.id === 'oral').prompt", context);
    if (source !== 'How do you feel about eating out?') throw new Error('question wording was changed');
    vm.runInContext("playerNames.host.gender = null;", context);
    if (context.getFilteredCards().length !== 5) throw new Error('unset gender did not retain all questions');
    if (context.getCardGenderTarget({ category: 'Blowjobs', prompt: 'How do you feel about blowjobs?' }) !== null
        || context.getCardGenderTarget({ prompt: 'A male-targeted prompt', targetGender: 'female' }) !== 'female'
        || context.getCardGenderTarget({ prompt: 'A general prompt', targetGender: 'any' }) !== null) {
        throw new Error('question targeting did not follow explicit metadata or default untagged cards to general');
    }
    vm.runInContext(`
        playerNames.host.gender = 'female';
        playerNames.partner.gender = 'male';
        activeTurn = 0;
        unspentDeck = [{ id: 'blow-job', targetGender: 'male', category: 'Blowjobs', prompt: 'How do you feel about blowjobs?' }];
        moveNextGenderTargetedCardToTop();
    `, context);
    if (vm.runInContext('activeTurn', context) !== 1) {
        throw new Error('gender-targeted card did not route to the matching player');
    }
});

check('paired player gender selections sync with the room profile', async () => {
    const storage = { getItem: () => null, setItem() {}, removeItem() {} };
    const writes = [];
    const roomRef = { child: path => ({ set: async value => writes.push([path, value]) }) };
    const context = vm.createContext({
        window: { localStorage: storage, sessionStorage: storage, currentRoomRole: 'host', roomRef },
        localStorage: storage, sessionStorage: storage,
        document: { body: { dataset: {} }, getElementById: () => null, querySelectorAll: () => [] },
        console
    });
    vm.runInContext(fs.readFileSync('js/app-state.js', 'utf8'), context);
    vm.runInContext(fs.readFileSync('js/app-logic.js', 'utf8'), context);
    context.savePlayerIdentity(0, 'Host', '❤️', 'female');
    await Promise.resolve();
    if (writes.length !== 1 || writes[0][0] !== 'playerNames/host' || writes[0][1].gender !== 'female'
        || vm.runInContext('getPlayerGender(0)', context) !== 'female') {
        throw new Error('paired room identity did not include the selected gender');
    }
});

check('Simple play restores conversation filters when a switch is cancelled', async () => {
    const source = fs.readFileSync('js/app-logic.js', 'utf8');
    const start = source.indexOf('const simplePlayNames =');
    const end = source.indexOf('\nfunction openNewGameFlow()', start);
    const builder = { dataset: { selectedPack: 'old' } };
    const status = { textContent: '' };
    const context = vm.createContext({
        window: {}, favoritesOnly: true, browseMode: true,
        document: { body: { dataset: { pack: 'old' } }, getElementById: id => id === 'roundBuilderModal' ? builder : status },
        applyRoundSelection: async () => false
    });
    vm.runInContext(source.slice(start, end), context);
    await context.openSelectedSimpleGame('conversation');
    if (builder.dataset.selectedPack !== 'old' || context.document.body.dataset.pack !== 'old'
        || !context.favoritesOnly || !context.browseMode || !status.textContent) {
        throw new Error('cancelled round changed prior filters or hid its status');
    }
});

check('Simple play host approval reserves the partner seat before approving', async () => {
    const source = fs.readFileSync('js/app-logic.js', 'utf8');
    const start = source.indexOf('function createJoinRequestsSection(');
    const end = source.indexOf('\nfunction setPairStatus(', start);
    class Node {
        constructor() { this.children = []; this.textContent = ''; }
        append(...nodes) { this.children.push(...nodes); }
        appendChild(node) { this.children.push(node); }
        setAttribute() {}
    }
    const writes = [];
    const status = new Node();
    const context = vm.createContext({
        console, pendingJoinRequests: { guest: { status: 'pending' } },
        describeJoinRequester: () => 'Guest wants to join',
        window: { currentRoomRole: 'host', roomRef: { child: path => ({
            once: async () => ({ val: () => false }),
            transaction: async update => { writes.push(['seat', update(null)]); return { committed: true }; },
            update: async value => writes.push([path, value.status])
        }) } },
        document: { createElement: () => new Node(), getElementById: id => id === 'simpleRoomStatus' ? status : null },
        setPairStatus: () => {}
    });
    vm.runInContext(source.slice(start, end), context);
    const section = context.createJoinRequestsSection('Waiting');
    const request = section.children.find(node => node.className === 'room-request-item');
    const approve = request.children[1].children[0];
    approve.onclick();
    await new Promise(resolve => setImmediate(resolve));
    if (JSON.stringify(writes) !== JSON.stringify([['seat', 'guest'], ['joinRequests/guest', 'approved']])) {
        throw new Error('host approval did not reserve the partner seat before confirming');
    }
});

check('Split comparison banks preserve legacy questions and game boundaries', () => {
    const curious = JSON.parse(fs.readFileSync('curious-together-questions.json', 'utf8'));
    const current = comparisonBank();
    const experience = JSON.parse(fs.readFileSync('never-have-i-ever-questions.json', 'utf8'));
    const legacy = JSON.parse(fs.readFileSync('compare-first-questions.json', 'utf8'));
    if (Object.keys(curious).some(key => key.startsWith('experience'))
        || (!Array.isArray(experience.items) && Object.keys(experience).some(key => !key.startsWith('experience')))) {
        throw new Error('Question banks contain another game’s sets');
    }
    for (const [key, questions] of Object.entries(legacy)) {
        if (!Array.isArray(current[key]) || !Array.isArray(questions) || !questions.length) {
            throw new Error(`${key} is missing from the current bank or legacy snapshot`);
        }
    }
    if (Array.isArray(experience.items) && experience.items.length !== Object.values(current)
        .filter(Array.isArray).flat().filter(question => question.id.startsWith('experience')).length) {
        throw new Error('Never Have I Ever questions were lost while loading the split bank');
    }
});
check('Split comparison banks load separately, cache offline, and report failures', async () => {
    const source = fs.readFileSync('js/compare-first.js', 'utf8');
    const end = source.indexOf('    function draftKey(');
    if (end < 0) throw new Error('Comparison bank loader not found');
    const calls = [];
    let fail = true;
    const context = vm.createContext({
        window: {},
        fetch: async url => {
            calls.push(url);
            if (fail && url.startsWith('never-have-i-ever-questions.json')) return { ok: false, status: 503 };
            return fetchComparisonBank(url);
        }
    });
    vm.runInContext(`${source.slice(0, end)}window.testLoadBank = loadBank;\n})();`, context);
    try {
        await context.window.testLoadBank();
        throw new Error('Failed question bank was accepted');
    } catch (error) {
        if (!error.message.includes('never-have-i-ever-questions.json returned 503')) throw error;
    }
    fail = false;
    const loaded = await context.window.testLoadBank();
    if (JSON.stringify(loaded) !== JSON.stringify(comparisonBank())) throw new Error('Split banks were not loaded together');
    const serviceWorker = fs.readFileSync('sw.js', 'utf8');
    for (const url of new Set(calls)) {
        if (!serviceWorker.includes(`'./${url}'`)) throw new Error(`${url} is not cached for offline use`);
    }
});
check('Expanded questions load for new rounds and removed legacy IDs reopen', async () => {
    const source = fs.readFileSync('js/compare-first.js', 'utf8');
    const context = vm.createContext({ window: {}, fetch: fetchComparisonBank });
    vm.runInContext(source.replace(/\}\)\(\);\s*$/, 'window.testBank = { loadBank, questionPool, questionsForMetadata };\n})();'), context);
    const data = await context.window.testBank.loadBank();
    const bold = await context.window.testBank.questionPool('sexual-v4', 'random');
    if (!bold.some(question => question.id === 'sexual-v2-1000')
        || bold.some(question => question.id === 'sexual-v2-179')) {
        throw new Error('Expanded or retired Bold & Intimate questions are not filtered correctly');
    }
    const experience = await context.window.testBank.questionPool('experience-v4', 'random', ['sexual']);
    if (!experience.some(question => question.id === 'experience-gap-103')) {
        throw new Error('Added Never Have I Ever questions are missing from new rounds');
    }
    const legacy = JSON.parse(fs.readFileSync('compare-first-questions.json', 'utf8'));
    for (const [type, id, key] of [
        ['sexual-v5', 'sexual-v2-21', 'sexual-v2'],
        ['experience-v4', 'experience-added-150', 'experience-added']
    ]) {
        const restored = context.window.testBank.questionsForMetadata(data, { type, length: 1, seed: 1, selection: id });
        if (restored[0]?.prompt !== legacy[key].find(question => question.id === id)?.prompt) {
            throw new Error(`${id} did not reopen from the legacy snapshot`);
        }
    }
});
check('Compare First question sets have unique prompts', () => {
    const sets = comparisonBank();
    const ids = new Set();
    for (const [name, count] of [['relationship', 93], ['sexual', 140], ['sexual-v2', sets['sexual-v2'].length], ['experience', 100], ['experience-lighthearted', 30], ['experience-original', 275], ['experience-added', sets['experience-added'].length]]) {
        const prompts = new Set();
        if (!Array.isArray(sets[name]) || sets[name].length !== count) throw new Error(`${name} must have ${count} questions`);
        for (const question of sets[name]) {
            const prompt = question.prompt.trim().toLowerCase();
            if (!(question.id.startsWith(`${name}-`) || (name === 'experience-added' && question.id.startsWith('experience-gap-')))
                || ids.has(question.id) || prompts.has(prompt) || !prompt) {
                throw new Error(`Invalid or duplicate question in ${name}`);
            }
            ids.add(question.id);
            prompts.add(prompt);
        }
    }
});
check('New Never Have I Ever categories contain 25 distinct original prompts each', () => {
    const bank = comparisonBank();
    const categories = ['romance', 'embarrassing', 'travel', 'food', 'firsts', 'relationships', 'silly', 'spicy', 'social', 'deep', 'domestic'];
    const original = bank['experience-original'];
    for (const category of categories) {
        if (original.filter(question => question.category === category).length !== 25) throw new Error(`${category} must have 25 prompts`);
    }
    if (original.some(question => !categories.includes(question.category))) throw new Error('Unknown category');
    const prompts = [...bank.experience, ...bank['experience-lighthearted'], ...original, ...bank['experience-added']].map(question => question.prompt.trim().toLowerCase());
    if (new Set(prompts).size !== prompts.length) throw new Error('Duplicate experience prompt');
    const expected = { sexual: 5, spicy: 2, relationships: 1, embarrassing: 2 };
    for (const [category, count] of Object.entries(expected)) {
        if (bank['experience-added'].slice(0, 10).filter(question => question.category === category).length !== count) throw new Error(`Wrong added count for ${category}`);
    }
    const newQuestions = bank['experience-added'].filter(question => {
        const id = Number(question.id.split('-').at(-1));
        return id >= 223 && id <= 309;
    });
    if (newQuestions.length !== 87 || newQuestions.filter(question => question.category === 'sexual').length !== 75
        || newQuestions.filter(question => question.category === 'relationships').length !== 12) {
        throw new Error('Existing added experience prompts have incorrect categories');
    }
    if (Array.isArray(JSON.parse(fs.readFileSync('never-have-i-ever-questions.json', 'utf8')).items)
        && bank['experience-added'].length !== JSON.parse(fs.readFileSync('never-have-i-ever-questions.json', 'utf8')).items
            .filter(question => question.id.startsWith('experience-added-') || question.id.startsWith('experience-gap-')).length) {
        throw new Error('User-added Never Have I Ever questions were not loaded');
    }
});
check('Compare First distinguishes shared boundaries from opportunities', () => {
    const context = vm.createContext({ window: {} });
    vm.runInContext(fs.readFileSync('js/compare-first.js', 'utf8'), context);
    const classify = context.window.classifyOpennessAnswers;
    for (const [a, b, expected] of [
        ['O', 'O', 'Matching yes'], ['N', 'N', 'Not for me'],
        ['O', 'M', 'Maybe'], ['M', 'M', 'Maybe'],
        ['O', 'N', 'Not for me'], ['M', 'N', 'Not for me'],
        ['o', 'O', 'Matching yes'], ['m', 'O', 'Maybe'], ['n', 'M', 'Not for me']
    ]) {
        if (classify(a, b) !== expected || classify(b, a) !== expected) {
            throw new Error(`Incorrect comparison for ${a}/${b}`);
        }
    }
});
check('Room offers Curious Together and Never Have I Ever separately', () => {
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const comparison = fs.readFileSync('js/compare-first.js', 'utf8');
    if (!logic.includes("'Curious Together', 'Explore what you are each open to'")
        || !logic.includes("addChoice('Never Have I Ever'")
        || !comparison.includes("element('h2', 'Curious Together')")
        || !comparison.includes('`Curious Together: ${selected.name}`')
        || !comparison.includes("'Never Have I Ever results'")) {
        throw new Error('comparison game names or setup are missing');
    }
});
check('Comparison stays in progress until both partners submit', async () => {
    const source = fs.readFileSync('js/app-logic.js', 'utf8');
    const start = source.indexOf('async function isRoomGameInProgress()');
    const end = source.indexOf('\n// Resolves true', start);
    if (start < 0 || end < 0) throw new Error('room progress function not found');
    const values = { 'compareFirst/current': 'session', 'compareFirst/sessions/session/type': 'experience', 'members/partner': 'partner' };
    const room = {
        child(path) {
            return {
                child: key => this.child(`${path}/${key}`),
                once: async () => {
                    if (path.endsWith('/partner') && path.includes('/answers/') && !values[path]) {
                        const error = new Error('not revealed');
                        error.code = 'PERMISSION_DENIED';
                        throw error;
                    }
                    return { val: () => values[path] ?? null, exists: () => values[path] != null };
                }
            };
        }
    };
    const context = vm.createContext({
        window: { roomRef: room, currentRoomRole: 'host', firebase: { auth: () => ({ currentUser: { uid: 'host' } }) } },
        currentRoomGameMode: 'compare-first'
    });
    vm.runInContext(source.slice(start, end), context);
    if (!(await context.isRoomGameInProgress())) throw new Error('empty round was marked complete');
    values['compareFirst/sessions/session/answers/host'] = 'H'.repeat(100);
    if (!(await context.isRoomGameInProgress())) throw new Error('one submission was marked complete');
    values['compareFirst/sessions/session/answers/partner'] = 'N'.repeat(100);
    if (await context.isRoomGameInProgress()) throw new Error('two submissions were not marked complete');
    delete values['compareFirst/sessions/session/type'];
    if (await context.isRoomGameInProgress()) throw new Error('deleted result blocked starting a new game');
});
check('Shared comparison starts open on both devices over the room drawer', async () => {
    const bank = comparisonBank();
    const values = { 'members/host': 'host', 'members/partner': 'partner', gameMode: 'conversation' };
    const listeners = new Map();
    const room = {
        child(path) {
            return {
                once: async () => ({ val: () => values[path] ?? null }),
                set: async value => {
                    if (values[path] === value) return;
                    values[path] = value;
                    for (const listener of listeners.get(path) || []) listener({ val: () => value });
                },
                on: (event, listener) => {
                    if (!listeners.has(path)) listeners.set(path, new Set());
                    listeners.get(path).add(listener);
                    listener({ val: () => values[path] ?? null });
                },
                off: (event, listener) => listeners.get(path)?.delete(listener)
            };
        }
    };
    class Node {
        constructor(tag, hidden = false) {
            this.tag = tag;
            this.children = [];
            const classes = new Set(hidden ? ['hidden'] : []);
            this.classList = {
                add: name => classes.add(name),
                remove: name => classes.delete(name),
                contains: name => classes.has(name)
            };
        }
        append(...nodes) { this.children.push(...nodes); nodes.forEach(node => { node.parentNode = this; }); }
        replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
        setAttribute(name, value) { this[name] = value; }
        addEventListener() {}
        dispatchEvent() {}
        querySelector() { return null; }
    }
    let sessionNumber = 0;
    const devices = ['host', 'partner'].map(role => {
        const nodes = {
            compareFirstView: new Node('section', true),
            appDrawer: new Node('drawer'),
            drawerOverlay: new Node('overlay'),
            roundBuilderModal: new Node('modal', true),
            guessMeSetupModal: new Node('modal', true),
            simpleRoomModal: new Node('modal', true)
        };
        const context = vm.createContext({
            window: { roomRef: room, currentRoomRole: role, firebase: { auth: () => ({ currentUser: { uid: role } }) } },
            firebase: { database: { ServerValue: { TIMESTAMP: Date.now() } } },
            document: {
                body: new Node('body'),
                getElementById: id => nodes[id] || null,
                querySelector: () => null,
                createElement: tag => new Node(tag)
            },
            localStorage: { setItem() {}, removeItem() {} },
            readStoredValue: (key, fallback) => fallback,
            fetch: fetchComparisonBank,
            closeDrawer: () => { nodes.appDrawer.classList.add('hidden'); nodes.drawerOverlay.classList.add('hidden'); },
            closeRoundBuilder: () => nodes.roundBuilderModal.classList.add('hidden'),
            closeGuessMeSetup: () => nodes.guessMeSetupModal.classList.add('hidden'),
            setModalOpen: (node, open) => node.classList[open ? 'remove' : 'add']('hidden'),
            isSeatedRoomMember: () => true,
            partnerConnected: true,
            confirmRoomSwitch: async () => true,
            createCardRoundId: () => `session-${++sessionNumber}`,
            Event: class { constructor(type) { this.type = type; } },
            setTimeout, clearTimeout, console, showHomeView() {}, showToast() {}
        });
        const logic = fs.readFileSync('js/app-logic.js', 'utf8');
        vm.runInContext(logic.slice(logic.indexOf('function closeIncomingRoomOverlays()'), logic.indexOf('\nfunction setActiveNavigationView')), context);
        vm.runInContext(fs.readFileSync('js/compare-first.js', 'utf8'), context);
        room.child('gameMode').on('value', snapshot => {
            if (snapshot.val() === 'compare-first') context.window.attachOpennessComparison();
        });
        return { context, nodes };
    });
    const flush = () => new Promise(resolve => setImmediate(resolve));
    devices[0].context.window.openCompareFirstSetup(true, { count: 7, categories: ['romance', 'food'] });
    const configuredView = devices[0].nodes.compareFirstView;
    const configuredCategories = configuredView.children.find(node => node.tag === 'fieldset').children.slice(1).map(label => label.children[0]);
    const configuredLength = configuredView.children.find(node => node.tag === 'label' && node.children.length === 2).children[1];
    if (configuredLength.value !== '7' || configuredCategories.filter(input => input.checked).map(input => input.value).join(',') !== 'romance,food'
        || configuredCategories.some(input => !input.disabled)) {
        throw new Error('experience settings were not preserved in the connected setup');
    }
    devices[0].context.window.openCompareFirstSetup(false, { count: 13, questionSet: 'sexual-v4' });
    const configuredSet = configuredView.children.find(node => node.tag === 'fieldset').children.slice(1).map(label => label.children[0]);
    const setLength = configuredView.children.find(node => node.tag === 'label' && node.children.length === 2).children[1];
    if (!configuredSet.find(input => input.value === 'sexual-v4')?.checked || configuredSet.some(input => !input.disabled) || setLength.value !== '13') {
        throw new Error('Curious Together settings were not preserved in the connected setup');
    }
    for (let round = 0; round < 3; round++) {
        for (const { nodes } of devices) {
            nodes.appDrawer.classList.remove('hidden');
            nodes.drawerOverlay.classList.remove('hidden');
        }
        devices[1].nodes.simpleRoomModal.classList.remove('hidden');
        devices[0].context.window.openCompareFirstSetup(true);
        const categoryLabels = devices[0].nodes.compareFirstView.children.find(node => node.tag === 'fieldset').children.slice(1);
        const categoryInputs = categoryLabels.map(label => label.children[0]);
        if (categoryInputs[0].checked || !categoryInputs[1].checked
            || categoryInputs.slice(2).some(input => input.checked)
            || categoryLabels[9].children[1].textContent !== 'Flirting & Attraction') {
            throw new Error('Default categories or flirting label are incorrect');
        }
        if (round !== 1) {
            categoryInputs[1].checked = false;
            categoryInputs[round === 0 ? 0 : 2].checked = true;
            if (round === 2) categoryInputs[5].checked = true;
            await categoryInputs[round === 0 ? 0 : 2].onchange();
        }
        const select = devices[0].nodes.compareFirstView.children.find(node => node.tag === 'details').children[1].children[0];
        select.value = 'random';
        await select.onchange();
        const selectedCategories = round === 0 ? ['sexual'] : round === 1 ? ['lighthearted'] : ['romance', 'food'];
        const available = Object.values(bank).filter(Array.isArray).flat()
            .filter(question => question.id.startsWith('experience')
                && selectedCategories.includes(question.category)).length;
        if (!devices[0].nodes.compareFirstView.children.some(node => node.textContent?.startsWith(`${available} questions available`))) {
            throw new Error('Random selection did not reflect the selected category');
        }
        const length = devices[0].nodes.compareFirstView.children.find(node => node.tag === 'label' && node.children.length === 2).children[1];
        length.value = round === 0 ? '3' : round === 1 ? '31' : '60';
        const start = devices[0].nodes.compareFirstView.children.find(node => node.textContent === 'Start Never Have I Ever');
        await start.onclick();
        await flush();
        const meta = values[`compareFirst/history/session-${round + 1}`];
        if (meta?.type !== 'experience-v4' || meta.selection?.split(',').length !== Number(length.value)) {
            throw new Error('New experience round did not save its timeframe and selection');
        }
        const ids = meta.selection.split(',');
        if (round < 2) {
            const allowed = round === 0
                ? [...bank.experience, ...bank['experience-added'].filter(question => question.category === 'sexual')]
                : [...bank['experience-lighthearted'], ...bank['experience-added'].filter(question => question.category === 'lighthearted')];
            if (ids.some(id => !allowed.some(question => question.id === id))) throw new Error('Round included questions from the wrong category');
        }
        if (round === 2) {
            const chosen = ids.map(id => [...bank['experience-original'], ...bank['experience-added']].find(question => question.id === id));
            if (chosen.some(question => !question || !['romance', 'food'].includes(question.category))
                || chosen.filter(question => question.category === 'romance').length !== 27
                || chosen.filter(question => question.category === 'food').length !== 33
                || !chosen.some(question => question.id === 'experience-added-105')) {
                throw new Error('Mixed round did not include both selected categories');
            }
        }
        const prompts = [];
        for (const { nodes } of devices) {
            if (!nodes.appDrawer.classList.contains('hidden') || !nodes.drawerOverlay.classList.contains('hidden')
                || !nodes.simpleRoomModal.classList.contains('hidden')
                || nodes.compareFirstView.classList.contains('hidden')
                || !nodes.compareFirstView.children.some(node => node.textContent?.startsWith(`Question 1 of ${length.value}`))) {
                throw new Error(`comparison round ${round + 1} did not open on both devices`);
            }
            prompts.push(nodes.compareFirstView.children.find(node => node.tag === 'h3')?.textContent);
            if (!nodes.compareFirstView.children.some(node => node.textContent?.includes('Before you and your current partner were together, had you ever'))
                || !nodes.compareFirstView.children.some(node => node.textContent?.includes('Answer only about experiences before'))) {
                throw new Error('New experience round did not show its timeframe');
            }
        }
        if (!prompts[0] || prompts[0] !== prompts[1]) throw new Error('shared seeded selection differs between devices');
    }
    devices[1].nodes.simpleRoomModal.classList.remove('hidden');
    devices[0].context.window.openCompareFirstSetup(false, { count: 3, questionSet: 'relationship' });
    const startCurious = devices[0].nodes.compareFirstView.children.find(node => node.textContent === 'Start Life Together');
    await startCurious.onclick();
    await flush();
    if (!devices[1].nodes.simpleRoomModal.classList.contains('hidden')
        || devices[1].nodes.compareFirstView.classList.contains('hidden')
        || !devices[1].nodes.compareFirstView.children.some(node => node.textContent?.startsWith('Question 1 of 3'))) {
        throw new Error('Curious Together did not open for the guest');
    }
    for (const [experience, settings] of [
        [false, { count: 4, questionSet: 'relationship-v2' }],
        [true, { count: 3, categories: ['travel'] }]
    ]) {
        const started = await devices[0].context.window.startSimpleComparison(experience, settings);
        await flush();
        const meta = values[`compareFirst/history/session-${sessionNumber}`];
        if (!started || meta.length !== settings.count || !meta.type.startsWith(experience ? 'experience' : 'relationship')) {
            throw new Error('Direct comparison start did not preserve the requested setup');
        }
        if (experience) {
            const allowed = [...bank['experience-original'], ...bank['experience-added']].filter(question => question.category === 'travel');
            if (meta.selection.split(',').some(id => !allowed.some(question => question.id === id))) {
                throw new Error('Direct experience start ignored selected categories');
            }
        }
        for (const { nodes } of devices) {
            if (!nodes.compareFirstView.children.some(node => node.textContent?.startsWith(`Question 1 of ${settings.count}`))) {
                throw new Error('Direct comparison start did not open on both devices');
            }
        }
    }
    try {
        await devices[0].context.window.startSimpleComparison(true, { count: 100, categories: ['travel'] });
        throw new Error('unavailable selection unexpectedly started');
    } catch (error) {
        if (!error.message.includes('questions are available')) throw error;
    }
    devices.forEach(({ context }) => context.window.detachOpennessComparison());
});
check('Saved comparison history reopens and requires both deletion approvals', async () => {
    const bank = comparisonBank();
    const legacyBank = JSON.parse(fs.readFileSync('compare-first-questions.json', 'utf8'));
    const allExperiences = [...bank.experience, ...bank['experience-lighthearted'], ...bank['experience-original'], ...bank['experience-added']];
    const categoryCount = category => allExperiences.filter(question => question.category === category).length;
    const data = {
        members: { host: 'host', partner: 'partner' },
        compareFirst: {
            current: 'saved',
            history: { saved: { type: 'sexual-v4', length: 3, seed: 123, createdAt: 1700000000000 } },
            sessions: { saved: { type: 'sexual-v4', answers: { host: 'oMN', partner: 'OMN' } } }
        }
    };
    const ref = path => ({
        child: suffix => ref(`${path}/${suffix}`),
        once: async () => {
            const value = path.split('/').filter(Boolean).reduce((obj, key) => obj?.[key], data) ?? null;
            return { val: () => value, exists: () => value !== null };
        },
        set: async value => {
            const keys = path.split('/').filter(Boolean);
            let obj = data;
            for (const key of keys.slice(0, -1)) obj = obj[key] ||= {};
            obj[keys.at(-1)] = value;
        },
        remove: async () => {
            const keys = path.split('/').filter(Boolean);
            const obj = keys.slice(0, -1).reduce((value, key) => value?.[key], data);
            if (obj) delete obj[keys.at(-1)];
        },
        on: (event, listener) => listener({ val: () => data.compareFirst.current }),
        off() {}
    });
    class Node {
        constructor(tag) {
            this.tag = tag;
            this.children = [];
            this.classList = { add() {}, remove() {}, contains: () => true };
        }
        append(...nodes) { this.children.push(...nodes); nodes.forEach(node => { node.parentNode = this; }); }
        replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
        setAttribute(name, value) { this[name] = value; }
        addEventListener() {}
        querySelector() { return null; }
    }
    const flush = () => new Promise(resolve => setImmediate(resolve));
    const devices = ['host', 'partner'].map(role => {
        const view = new Node('section');
        const context = vm.createContext({
            window: { roomRef: ref(''), currentRoomRole: role, firebase: { auth: () => ({ currentUser: { uid: role } }) } },
            document: { body: new Node('body'), getElementById: id => id === 'compareFirstView' ? view : null,
                querySelector: () => null, createElement: tag => new Node(tag), createTextNode: text => ({ textContent: text }) },
            isSeatedRoomMember: () => true, fetch: fetchComparisonBank,
            partnerConnected: true, currentRoomGameMode: 'compare-first',
            firebase: { database: { ServerValue: { TIMESTAMP: 1700000000000 } } },
            confirmRoomSwitch: async () => true, createCardRoundId: () => 'new-round',
            readStoredValue: (key, fallback) => fallback, localStorage: { setItem() {}, removeItem() {} },
            confirm: () => true, setTimeout, clearTimeout, console, showToast() {}, showHomeView() {}
        });
        vm.runInContext(fs.readFileSync('js/compare-first.js', 'utf8'), context);
        return { context, view };
    });
    const card = device => device.view.children.find(node => node.tag === 'section');
    const click = (node, label) => {
        const target = node.children.find(child => child.tag === 'button' && child.textContent === label);
        if (!target) throw new Error(`Missing ${label}`);
        return target.onclick();
    };
    await devices[0].context.window.openComparisonHistory();
    await click(card(devices[0]), 'Review answers');
    await flush();
    if (!devices[0].view.children.some(node => node.textContent === 'Curious Together results')
        || !devices[0].view.children.some(node => node.tag === 'details' && node.children.some(child => child.textContent?.includes('You: Yes (Fantasy); partner: Yes')))) {
        throw new Error('Saved answers were not restored with their fantasy marker');
    }
    const resultGroup = devices[0].view.children.find(node => node.tag === 'details' && node.children.some(child => child.textContent?.includes('You: Yes (Fantasy); partner: Yes')));
    await click(resultGroup, 'Save for a conversation');
    await devices[1].context.window.openSavedConversations();
    if (!card(devices[1])?.children.some(node => node.textContent?.includes('Saved by your partner'))) throw new Error('Partner could not see saved question');
    await click(card(devices[1]), 'Remove from list');
    if (Object.keys(data.compareFirst.sessions.saved.savedQuestions).length) throw new Error('Partner could not remove saved question');
    await devices[0].context.window.openComparisonHistory();
    await click(card(devices[0]), 'Review answers');
    await flush();
    await click(devices[0].view.children.find(node => node.tag === 'details' && node.children.some(child => child.textContent?.includes('You: Yes (Fantasy); partner: Yes'))), 'Save for a conversation');
    devices[0].context.window.openCompareFirstSetup();
    const choices = devices[0].view.children.find(node => node.tag === 'fieldset');
    const lifeRadio = choices.children[1].children[0];
    const sexRadio = choices.children[2].children[0];
    if (!lifeRadio.checked || sexRadio.checked) throw new Error('Life Together is not the default set');
    const selects = devices[0].view.children.filter(node => node.tag === 'label');
    const sexualLength = selects[0].children[1];
    const sexualMode = devices[0].view.children.find(node => node.tag === 'details').children[1].children[0];
    sexRadio.checked = true;
    await sexRadio.onchange();
    if (sexualLength.max !== '140' || sexualLength.value !== '20') throw new Error('Bold & Intimate length was not updated');
    sexualLength.value = '120';
    lifeRadio.checked = true;
    await lifeRadio.onchange();
    if (sexualLength.max !== '80' || sexualLength.value !== '80') throw new Error('Life Together length was not capped');
    sexRadio.checked = true;
    await sexRadio.onchange();
    sexualLength.value = '2';
    sexualMode.value = 'fresh';
    await sexualMode.onchange();
    const originalSeeded = (() => {
        const questions = legacyBank['sexual-v2'].slice(0, 140);
        let state = 123;
        for (let i = questions.length - 1; i > 0; i--) {
            state = (state * 48271) % 2147483647;
            const j = state % (i + 1);
            [questions[i], questions[j]] = [questions[j], questions[i]];
        }
        return questions.slice(0, 3).map(question => question.id);
    })();
    const retiredIds = [151, 152, 155, 156, 159, 160, 163, 164, 165, 166, 167, 168, 169, 170, 177, 178, 179, 180, 181, 182, 191, 192, 200, 201, 206, 262, 213, 214, 215, 216, 217, 218, 221, 222, 223, 224, 225].map(id => `sexual-v2-${id}`);
    const availableFresh = bank['sexual-v2'].filter(question => !retiredIds.includes(question.id) && !originalSeeded.includes(question.id)).length;
    if (!devices[0].view.children.some(node => node.textContent?.startsWith(`${availableFresh} questions available`))) throw new Error('Fresh question count is wrong');
    await click(devices[0].view, 'Start Bold & Intimate');
    const fresh = data.compareFirst.history['new-round'];
    if (fresh.type !== 'sexual-v5' || fresh.selection.split(',').length !== 2) throw new Error('Fresh selection was not saved');
    const selected = fresh.selection.split(',');
    if (!resultGroup.children.some(node => node.textContent?.includes(legacyBank['sexual-v2'].find(question => question.id === originalSeeded[0]).prompt))) {
        throw new Error('Legacy seeded round no longer restores its original question order');
    }
    if (selected.some(id => originalSeeded.includes(id))) throw new Error('Fresh selection repeated a previous question');
    delete data.compareFirst.history['new-round'];
    delete data.compareFirst.sessions['new-round'];
    devices[0].context.window.openCompareFirstSetup();
    const newChoices = devices[0].view.children.find(node => node.tag === 'fieldset');
    const newRadio = newChoices.children[2].children[0];
    newRadio.checked = true;
    await newRadio.onchange();
    const inputs = devices[0].view.children.filter(node => node.tag === 'label');
    const length = inputs[0].children[1];
    const mode = devices[0].view.children.find(node => node.tag === 'details').children[1].children[0];
    length.value = '4';
    mode.value = 'revisit';
    await mode.onchange();
    if (!devices[0].view.children.some(node => node.textContent?.startsWith('3 questions available'))) throw new Error('Revisit count is wrong');
    await click(devices[0].view, 'Start Bold & Intimate');
    if (data.compareFirst.sessions['new-round']) throw new Error('Oversized revisit round was created');
    length.value = '3';
    await click(devices[0].view, 'Start Bold & Intimate');
    if (data.compareFirst.history['new-round'].selection.split(',').some(id => !originalSeeded.includes(id))) throw new Error('Revisit selected an unseen question');
    devices.forEach(device => device.context.window.attachOpennessComparison());
    await flush();
    const prompts = devices.map(device => device.view.children.find(node => node.tag === 'h3')?.textContent);
    if (!prompts[0] || prompts[0] !== prompts[1]) throw new Error('Filtered question order differs between devices');
    devices.forEach(device => device.context.window.detachOpennessComparison());
    for (const [type, ids, expected] of [
        ['sexual-v5', ['sexual-v2-12', 'sexual-v2-13'], 1],
        ['sexual-v5', ['sexual-v2-14', 'sexual-v2-15'], 0],
        ['relationship-v3', ['relationship-05', 'relationship-81'], 1]
    ]) {
        devices.forEach(device => device.context.window.detachOpennessComparison());
        data.compareFirst.history['new-round'] = { type, length: 2, seed: 1, selection: ids.join(',') };
        data.compareFirst.sessions['new-round'] = { type, answers: { host: 'OM', partner: 'MO' } };
        devices.forEach(device => device.context.window.attachOpennessComparison());
        await flush();
        if (!devices[0].view.children.some(node => node.tag === 'details'
            && node.children[0].textContent === `Complementary roles (${expected})`)) {
            throw new Error(`${type} matched an edited pair incorrectly or missed an unchanged pair`);
        }
    }
    devices.forEach(device => device.context.window.detachOpennessComparison());
    data.compareFirst.history['new-round'] = { type: 'relationship-v2', length: 3, seed: 123 };
    data.compareFirst.sessions['new-round'] = { type: 'relationship-v2', answers: { host: 'OOO', partner: 'OOO' } };
    const legacyLife = bank.relationship.slice(0, 80);
    let lifeSeed = 123;
    for (let i = legacyLife.length - 1; i > 0; i--) {
        lifeSeed = (lifeSeed * 48271) % 2147483647;
        const j = lifeSeed % (i + 1);
        [legacyLife[i], legacyLife[j]] = [legacyLife[j], legacyLife[i]];
    }
    devices.forEach(device => device.context.window.attachOpennessComparison());
    await flush();
    if (legacyLife.slice(0, 3).some(question => !devices[0].view.children.some(node =>
        node.tag === 'details' && node.children.some(child => child.textContent?.includes(question.prompt))))) {
        throw new Error('Legacy Life Together history no longer restores its original question selection');
    }
    devices.forEach(device => device.context.window.detachOpennessComparison());
    data.compareFirst.history.retired = { type: 'sexual-v5', length: 1, seed: 1, selection: 'sexual-v2-179' };
    data.compareFirst.sessions.retired = { type: 'sexual-v5', answers: { host: 'O', partner: 'O' } };
    data.compareFirst.current = 'retired';
    devices.forEach(device => device.context.window.attachOpennessComparison());
    await flush();
    if (!devices[0].view.children.some(node => node.tag === 'details' && node.children.some(child =>
        child.textContent?.includes(bank['sexual-v2'].find(question => question.id === 'sexual-v2-179').prompt)))) {
        throw new Error('Retired questions must remain available in existing results');
    }
    devices.forEach(device => device.context.window.detachOpennessComparison());
    devices[0].context.window.openCompareFirstSetup();
    const retiredRadio = devices[0].view.children.find(node => node.tag === 'fieldset').children[2].children[0];
    retiredRadio.checked = true;
    await retiredRadio.onchange();
    const retiredMode = devices[0].view.children.find(node => node.tag === 'details').children[1].children[0];
    retiredMode.value = 'revisit';
    await retiredMode.onchange();
    if (!devices[0].view.children.some(node => node.textContent?.startsWith('3 questions available'))) {
        throw new Error('Retired questions must be excluded from revisit rounds');
    }
    delete data.compareFirst.history.retired;
    delete data.compareFirst.sessions.retired;
    data.compareFirst.current = 'saved';
    delete data.compareFirst.history['new-round'];
    delete data.compareFirst.sessions['new-round'];
    devices[0].context.Math = Object.create(Math);
    devices[0].context.Math.random = () => 0;
    devices[0].context.window.openCompareFirstSetup();
    const randomChoices = devices[0].view.children.find(node => node.tag === 'fieldset');
    const randomRadio = randomChoices.children[2].children[0];
    randomRadio.checked = true;
    await randomRadio.onchange();
    const randomLength = devices[0].view.children.find(node => node.tag === 'label').children[1];
    const randomMode = devices[0].view.children.find(node => node.tag === 'details').children[1].children[0];
    randomLength.value = '140';
    randomMode.value = 'random';
    await randomMode.onchange();
    const activeBold = bank['sexual-v2'].filter(question => !retiredIds.includes(question.id)).length;
    if (randomMode.availableCount !== activeBold) throw new Error('Random question count did not reflect the expanded bank');
    await click(devices[0].view, 'Start Bold & Intimate');
    const randomRound = data.compareFirst.history['new-round'];
    const randomIds = randomRound.selection?.split(',') || [];
    if (randomRound.type !== 'sexual-v5' || randomIds.length !== 140
        || !randomIds.some(id => Number(id.split('-').at(-1)) >= 292)
        || randomIds.some(id => retiredIds.includes(id))) {
        throw new Error('Random Bold & Intimate rounds must save selections from the newly expanded bank');
    }
    delete data.compareFirst.history['new-round'];
    delete data.compareFirst.sessions['new-round'];
    devices[0].context.window.openCompareFirstSetup();
    const freshRadio = devices[0].view.children.find(node => node.tag === 'fieldset').children[2].children[0];
    freshRadio.checked = true;
    await freshRadio.onchange();
    const freshLength = devices[0].view.children.find(node => node.tag === 'label').children[1];
    freshLength.value = '140';
    await click(devices[0].view, 'Start Bold & Intimate');
    const freshIds = data.compareFirst.history['new-round'].selection.split(',');
    if (freshIds.length !== 140 || freshIds.some(id => retiredIds.includes(id))) {
        throw new Error('Fresh rounds must not include retired questions');
    }
    delete data.compareFirst.history['new-round'];
    delete data.compareFirst.sessions['new-round'];
    devices[0].context.window.openCompareFirstSetup();
    const lifeLength = devices[0].view.children.find(node => node.tag === 'label').children[1];
    const lifeMode = devices[0].view.children.find(node => node.tag === 'details').children[1].children[0];
    lifeLength.value = '80';
    lifeMode.value = 'random';
    await lifeMode.onchange();
    await click(devices[0].view, 'Start Life Together');
    const lifeRound = data.compareFirst.history['new-round'];
    if (lifeRound.type !== 'relationship-v3' || lifeRound.selection.split(',').length !== 80
        || !lifeRound.selection.split(',').some(id => Number(id.split('-').at(-1)) > 80)) {
        throw new Error('Random Life Together rounds must save selections from the expanded bank');
    }
    devices.forEach(device => device.context.window.attachOpennessComparison());
    await flush();
    const lifePrompts = devices.map(device => device.view.children.find(node => node.tag === 'h3')?.textContent);
    if (!lifePrompts[0] || lifePrompts[0] !== lifePrompts[1]
        || lifePrompts[0] !== bank.relationship.find(question => question.id === lifeRound.selection.split(',')[0]).prompt) {
        throw new Error('Expanded Life Together selection was not restored consistently on both devices');
    }
    devices.forEach(device => device.context.window.detachOpennessComparison());
    delete data.compareFirst.history['new-round'];
    delete data.compareFirst.sessions['new-round'];
    await devices[0].context.window.openSavedConversations();
    if (!card(devices[0])) throw new Error('Saved conversation disappeared after starting a round');
    await devices[0].context.window.openComparisonHistory();
    await click(card(devices[0]), 'Request deletion');
    if (!data.compareFirst.sessions.saved || !data.compareFirst.sessions.saved.deleteVotes.host) throw new Error('First vote deleted the result');
    await devices[1].context.window.openComparisonHistory();
    await click(card(devices[1]), 'Approve deletion');
    if (data.compareFirst.sessions.saved || data.compareFirst.history.saved) throw new Error('Mutual deletion did not remove the result and index');
    data.compareFirst.history = {
        old: { type: 'experience-v3', length: 1, seed: 1, selection: 'experience-001', createdAt: 1700000000000 },
        prior: { type: 'experience-v4', length: 1, seed: 1, selection: 'experience-002', createdAt: 1700000000001 }
    };
    data.compareFirst.sessions = {
        old: { type: 'experience-v3', answers: { host: 'H', partner: 'N' } },
        prior: { type: 'experience-v4', answers: { host: 'H', partner: 'N' } }
    };
    devices[0].context.window.openCompareFirstSetup(true);
    await flush();
    const experienceMode = devices[0].view.children.find(node => node.tag === 'details').children[1].children[0];
    const categoryInputs = devices[0].view.children.find(node => node.tag === 'fieldset').children.slice(1).map(label => label.children[0]);
    categoryInputs[1].checked = false;
    categoryInputs[0].checked = true;
    await categoryInputs[0].onchange();
    if (!devices[0].view.children.some(node => node.textContent?.startsWith(`${categoryCount('sexual') - 1} questions available`)
        && node.textContent.includes('different timeframe'))) throw new Error('Fresh questions incorrectly include legacy experience history');
    data.compareFirst.history.newPrompt = { type: 'experience-v4', length: 1, seed: 1, selection: 'experience-added-223', createdAt: 1700000000005 };
    data.compareFirst.sessions.newPrompt = { type: 'experience-v4', answers: { host: 'H', partner: 'N' } };
    await experienceMode.onchange();
    if (!devices[0].view.children.some(node => node.textContent?.startsWith(`${categoryCount('sexual') - 2} questions available`))) {
        throw new Error('Played new prompt remained in fresh questions');
    }
    experienceMode.value = 'revisit';
    await experienceMode.onchange();
    if (!devices[0].view.children.some(node => node.textContent?.startsWith('2 questions available'))) throw new Error('Revisit omitted the new prompt or included legacy history');
    delete data.compareFirst.history.newPrompt;
    delete data.compareFirst.sessions.newPrompt;
    categoryInputs[0].checked = false;
    categoryInputs[1].checked = true;
    await categoryInputs[1].onchange();
    if (!devices[0].view.children.some(node => node.textContent?.startsWith('0 questions available'))) throw new Error('Revisit did not filter by category');
    experienceMode.value = 'fresh';
    await experienceMode.onchange();
    if (!devices[0].view.children.some(node => node.textContent?.startsWith(`${categoryCount('lighthearted')} questions available`))) throw new Error('Fresh lighthearted count is wrong');
    data.compareFirst.history.light = { type: 'experience-v4', length: 1, seed: 1, selection: 'experience-lighthearted-001', createdAt: 1700000000002 };
    data.compareFirst.sessions.light = { type: 'experience-v4', answers: { host: 'H', partner: 'N' } };
    await experienceMode.onchange();
    if (!devices[0].view.children.some(node => node.textContent?.startsWith(`${categoryCount('lighthearted') - 1} questions available`))) throw new Error('Played lighthearted prompt remained fresh');
    experienceMode.value = 'revisit';
    await experienceMode.onchange();
    if (!devices[0].view.children.some(node => node.textContent?.startsWith('1 questions available'))) throw new Error('Played lighthearted prompt cannot be revisited');
    data.compareFirst.history.original = { type: 'experience-v4', length: 1, seed: 1, selection: 'experience-original-001', createdAt: 1700000000003 };
    data.compareFirst.sessions.original = { type: 'experience-v4', answers: { host: 'H', partner: 'N' } };
    categoryInputs[1].checked = false;
    categoryInputs[2].checked = true;
    await categoryInputs[2].onchange();
    if (!devices[0].view.children.some(node => node.textContent?.startsWith('1 questions available'))) throw new Error('Played original prompt cannot be revisited');
    experienceMode.value = 'fresh';
    await experienceMode.onchange();
    if (!devices[0].view.children.some(node => node.textContent?.startsWith(`${categoryCount('romance') - 1} questions available`))) throw new Error('Played original prompt remained fresh');
    categoryInputs[0].checked = true;
    categoryInputs[1].checked = true;
    await categoryInputs[2].onchange();
    const combinedCategories = ['sexual', 'lighthearted', 'romance'];
    const combinedAvailable = combinedCategories.reduce((total, category) => total + categoryCount(category), 0) - 3;
    if (!devices[0].view.children.some(node => node.textContent?.startsWith(`${combinedAvailable} questions available`))) throw new Error('Combined category count is wrong');
    categoryInputs.forEach(input => { input.checked = false; });
    await categoryInputs[0].onchange();
    if (!devices[0].view.children.some(node => node.textContent === 'Choose at least one question category.')
        || !devices[0].view.children.find(node => node.textContent === 'Start Never Have I Ever').disabled) {
        throw new Error('Empty category selection must prevent starting');
    }
    data.compareFirst.history.added = { type: 'experience-v4', length: 1, seed: 1, selection: 'experience-added-001', createdAt: 1700000000004 };
    data.compareFirst.sessions.added = { type: 'experience-v4', answers: { host: 'H', partner: 'N' } };
    categoryInputs[9].checked = true;
    await categoryInputs[9].onchange();
    if (!devices[0].view.children.some(node => node.textContent?.startsWith(`${categoryCount('spicy') - 1} questions available`))) throw new Error('Added question was not excluded from fresh category');
    experienceMode.value = 'revisit';
    await experienceMode.onchange();
    if (!devices[0].view.children.some(node => node.textContent?.startsWith('1 questions available'))) throw new Error('Added question cannot be revisited');
    await devices[0].context.window.openComparisonHistory();
    await click(card(devices[0]), 'Review answers');
    await flush();
    const addedResult = devices[0].view.children.find(node => node.tag === 'details'
        && node.children.some(child => child.textContent?.includes('had a crush on a boss')));
    if (!addedResult) throw new Error('Added question history did not reopen');
    await click(addedResult, 'Save for a conversation');
    await devices[0].context.window.openSavedConversations();
    if (!card(devices[0])?.children.some(node => node.textContent?.includes('had a crush on a boss'))) {
        throw new Error('Added question was not saved');
    }
    delete data.compareFirst.history.added;
    delete data.compareFirst.sessions.added;
    data.compareFirst.history.newPrompt = { type: 'experience-v4', length: 1, seed: 1, selection: 'experience-added-223', createdAt: 1700000000005 };
    data.compareFirst.sessions.newPrompt = { type: 'experience-v4', answers: { host: 'H', partner: 'N' } };
    await devices[0].context.window.openComparisonHistory();
    await click(card(devices[0]), 'Review answers');
    await flush();
    if (!devices[0].view.children.some(node => node.tag === 'details' && node.children.some(child =>
        child.textContent?.includes('Before you and your current partner were together, had you ever kissed someone without knowing their last name?')))) {
        throw new Error('New experience question history did not restore its prompt and timeframe');
    }
    delete data.compareFirst.history.newPrompt;
    delete data.compareFirst.sessions.newPrompt;
    await devices[0].context.window.openComparisonHistory();
    await click(card(devices[0]), 'Review answers');
    await flush();
    const originalResult = devices[0].view.children.find(node => node.tag === 'details'
        && node.children.some(child => child.textContent?.includes('learned a recipe specifically')));
    if (!originalResult) throw new Error('Original category history did not reopen');
    await click(originalResult, 'Save for a conversation');
    await devices[0].context.window.openSavedConversations();
    if (!card(devices[0])?.children.some(node => node.textContent?.includes('learned a recipe specifically'))) {
        throw new Error('Original category question was not saved');
    }
    delete data.compareFirst.history.original;
    delete data.compareFirst.sessions.original;
    await devices[0].context.window.openComparisonHistory();
    await click(card(devices[0]), 'Review answers');
    await flush();
    const lightResult = devices[0].view.children.find(node => node.tag === 'details'
        && node.children.some(child => child.textContent?.includes('fallen backward off your chair')));
    if (!lightResult) throw new Error('Lighthearted history did not reopen');
    await click(lightResult, 'Save for a conversation');
    await devices[0].context.window.openSavedConversations();
    if (!card(devices[0])?.children.some(node => node.textContent?.includes('fallen backward off your chair'))) {
        throw new Error('Lighthearted question was not saved');
    }
    delete data.compareFirst.history.light;
    delete data.compareFirst.sessions.light;
    await devices[0].context.window.openComparisonHistory();
    await click(card(devices[0]), 'Review answers');
    await flush();
    const priorResult = devices[0].view.children.find(node => node.tag === 'details'
        && node.children.some(child => child.textContent?.includes('Before you and your current partner were together, had you ever')));
    if (!priorResult) throw new Error('New experience results lost their timeframe');
    await click(priorResult, 'Save for a conversation');
    await devices[0].context.window.openSavedConversations();
    if (!card(devices[0])?.children.some(node => node.textContent?.includes('Before you and your current partner were together, had you ever'))) {
        throw new Error('Saved experience question lost its timeframe');
    }
    await devices[0].context.window.openComparisonHistory();
    const oldCard = devices[0].view.children.filter(node => node.tag === 'section')[1];
    await click(oldCard, 'Review answers');
    await flush();
    if (!devices[0].view.children.some(node => node.tag === 'details'
        && node.children.some(child => child.textContent?.includes('Have you ever had a one-night stand?')))
        || devices[0].view.children.some(node => node.tag === 'details'
            && node.children.some(child => child.textContent?.includes('Before you and your current partner were together')))) {
        throw new Error('Legacy experience result was reinterpreted');
    }
    devices[0].context.window.openCompareFirstSetup();
    await click(devices[0].view, 'Create a custom prompt round');
    const customInput = devices[0].view.children.find(node => node.tag === 'label').children[0];
    customInput.value = 'First custom prompt\nSecond custom prompt';
    await click(devices[0].view, 'Start custom round');
    const custom = data.compareFirst.history['new-round'];
    if (custom.type !== 'custom-v1' || custom.length !== 2 || custom.prompts !== customInput.value) {
        throw new Error('Custom round did not save its prompts');
    }
    devices.forEach(device => device.context.window.attachOpennessComparison());
    await flush();
    if (devices.some(device => !device.view.children.some(node => node.tag === 'h3' && node.textContent === 'First custom prompt'))) {
        throw new Error('Custom prompt differs across partners');
    }
    const fantasy = devices[0].view.children.find(node => node.className === 'comparison-fantasy').children[0];
    fantasy.checked = true;
    fantasy.onchange();
    await click(devices[0].view, 'Yes');
    await click(devices[0].view, 'Maybe');
    await click(devices[0].view, 'Submit answers');
    if (devices[0].view.children.some(node => node.textContent === 'Curious Together results')) {
        throw new Error('Custom results were revealed before both partners answered');
    }
    await click(devices[1].view, 'Yes');
    await click(devices[1].view, 'Not for me');
    await click(devices[1].view, 'Submit answers');
    if (data.compareFirst.sessions['new-round'].answers.host !== 'oM'
        || data.compareFirst.sessions['new-round'].answers.partner !== 'ON') {
        throw new Error('Custom answers or fantasy marker were not submitted');
    }
    devices.forEach(device => device.context.window.attachOpennessComparison());
    await flush();
    const customResult = devices[0].view.children.find(node => node.tag === 'details'
        && node.children.some(child => child.textContent?.includes('First custom prompt') && child.textContent.includes('Yes (Fantasy)')));
    if (!customResult) throw new Error('Custom answers or fantasy marker were not restored');
    await click(customResult, 'Save for a conversation');
    await devices[1].context.window.openSavedConversations();
    if (!devices[1].view.children.some(node => node.tag === 'section'
        && node.children.some(child => child.textContent === 'First custom prompt'))) {
        throw new Error('Partner could not view the saved custom prompt');
    }
    await devices[0].context.window.openComparisonHistory();
    if (!devices[0].view.children.some(node => node.tag === 'section'
        && node.children.some(child => child.textContent === 'Curious Together · Custom prompts'))) {
        throw new Error('Custom round was not retained in history');
    }
    devices.forEach(({ context }) => context.window.detachOpennessComparison());
});
check('Comparison resume shows private progress and confirmed partner submission', async () => {
    const bank = comparisonBank();
    const values = {
        'compareFirst/current': 'round',
        'compareFirst/sessions/round/type': 'experience-v4',
        'compareFirst/history/round': { type: 'experience-v4', length: 3, seed: 1, selection: 'experience-001,experience-002,experience-003' },
        'members/partner': 'partner',
        'compareFirst/sessions/round/answers/host': null,
        'compareFirst/sessions/round/submitted': { partner: true }
    };
    const classes = new Set(['hidden']);
    const nodes = {
        comparisonResumeCard: { classList: { add: name => classes.add(name), remove: name => classes.delete(name) } },
        comparisonResumeTitle: {}, comparisonResumeStatus: {}, comparisonRoomStatus: {}
    };
    const room = { child: path => ({ once: async () => ({ val: () => values[path] ?? null, exists: () => values[path] != null }) }) };
    const context = vm.createContext({
        window: { roomRef: room, currentRoomRole: 'host', firebase: { auth: () => ({ currentUser: { uid: 'host' } }) } },
        document: { getElementById: id => nodes[id] || null },
        currentRoomGameMode: 'compare-first', isSeatedRoomMember: () => true,
        fetch: fetchComparisonBank,
        readStoredValue: () => 'HN', console, showToast: message => { throw new Error(message); }
    });
    vm.runInContext(fs.readFileSync('js/compare-first.js', 'utf8'), context);
    await context.window.refreshComparisonResume();
    if (classes.has('hidden') || nodes.comparisonResumeStatus.textContent !== 'You: 2 of 3 · Partner: Submitted') {
        throw new Error('Resume did not show draft and partner submission');
    }
    values['compareFirst/sessions/round/submitted'] = {};
    await context.window.refreshComparisonResume();
    if (!nodes.comparisonRoomStatus.textContent.includes('Partner: Not yet confirmed')) throw new Error('Unconfirmed partner status was misrepresented');
    values['compareFirst/sessions/round/answers/host'] = 'HNP';
    values['compareFirst/sessions/round/submitted'] = { partner: true };
    await context.window.refreshComparisonResume();
    if (!classes.has('hidden')) throw new Error('Completed game offered as incomplete');
});
check('Compare First completes each set and compares the final answer', async () => {
    const bank = comparisonBank();
    const legacy = JSON.parse(fs.readFileSync('compare-first-questions.json', 'utf8'));
    for (const [type, count] of [['relationship', 80], ['sexual', 140], ['sexual-v2', 140], ['sexual-v3', 140], ['experience', 100]]) {
        class Node {
            constructor(tag) {
                this.tag = tag;
                this.children = [];
                this.classList = { add() {}, remove() {} };
            }
            append(...nodes) { this.children.push(...nodes); nodes.forEach(node => { node.parentNode = this; }); }
            replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
            setAttribute(name, value) { this[name] = value; }
            querySelector(selector) { return selector === '[role="alert"]' ? this.children.find(node => node.role === 'alert') : null; }
        }
        const view = new Node('section');
        const nodes = { compareFirstView: view };
        const values = {
            'compareFirst/sessions/session/type': type,
            'members/partner': 'partner',
            'compareFirst/sessions/session/answers/host': null,
            'compareFirst/sessions/session/answers/partner': null
        };
        const saved = new Map();
        let retry;
        const room = {
            child(path) {
                return {
                    once: async () => ({ val: () => values[path] }),
                    set: async value => { values[path] = value; },
                    on: (event, listener) => listener({ val: () => 'session' }),
                    off() {}
                };
            }
        };
        const context = vm.createContext({
            window: { roomRef: room, currentRoomRole: 'host', firebase: { auth: () => ({ currentUser: { uid: 'host' } }) } },
            document: {
                body: new Node('body'),
                getElementById: id => nodes[id] || null,
                querySelector: () => null,
                createElement: tag => new Node(tag),
                createTextNode: text => ({ textContent: text })
            },
            localStorage: { setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key) },
            readStoredValue: (key, fallback) => saved.has(key) ? saved.get(key) : fallback,
            fetch: fetchComparisonBank,
            setTimeout: fn => { retry = fn; return 1; },
            clearTimeout() {},
            console,
            showHomeView() {}
        });
        const flush = () => new Promise(resolve => setImmediate(resolve));
        const click = label => {
            const node = view.children.find(child => child.tag === 'button' && child.textContent === label);
            if (!node) throw new Error(`${type}: missing button ${label}`);
            return node.onclick();
        };
        const fantasyCheckbox = () => {
            const label = view.children.find(node => node.className === 'comparison-fantasy');
            return label?.children.find(node => node.tag === 'input');
        };
        vm.runInContext(fs.readFileSync('js/compare-first.js', 'utf8'), context);
        context.window.attachOpennessComparison();
        await flush();
        const heading = type === 'experience' ? 'Never Have I Ever' : `Curious Together · ${type === 'relationship' ? 'Life Together' : 'Bold & Intimate'}`;
        if (!view.children.some(node => node.tag === 'h2' && node.textContent === heading)) throw new Error(`${type}: incorrect game title`);
        for (let i = 0; i < count; i++) {
            if (!view.children.some(node => node.textContent && node.textContent.startsWith(`Question ${i + 1} of ${count}`))) {
                throw new Error(`${type}: incorrect progress at question ${i + 1}`);
            }
            if (type === 'sexual-v3' && (i === 0 || i === count - 1)) {
                const checkbox = fantasyCheckbox();
                if (!checkbox || checkbox.checked) throw new Error('fantasy control did not start unchecked');
                checkbox.checked = true;
                checkbox.onchange();
                if (i === 0) {
                    context.window.attachOpennessComparison();
                    await flush();
                    if (!fantasyCheckbox().checked) throw new Error('fantasy choice did not survive reload');
                }
            }
            click(type === 'experience'
                ? (i === 0 ? 'I haven’t' : (i === 2 || i === count - 1 ? 'Prefer not to say' : 'I have'))
                : (i === count - 1 ? 'Not for me' : 'Yes'));
        }
        click('Back');
        if (saved.get('closer_compare_first_session_host').length !== count - 1) throw new Error(`${type}: back did not save draft`);
        if (type === 'sexual-v3' && !fantasyCheckbox().checked) throw new Error('fantasy choice not restored by Back');
        click(type === 'experience' ? 'Prefer not to say' : 'Not for me');
        await click('Submit answers');
        await flush();
        const expected = type === 'experience' ? 'NHP' + 'H'.repeat(count - 4) + 'P'
            : type === 'sexual-v3' ? 'o' + 'O'.repeat(count - 2) + 'n' : 'O'.repeat(count - 1) + 'N';
        if (values['compareFirst/sessions/session/answers/host'] !== expected) {
            throw new Error(`${type}: incorrect submitted answer string`);
        }
        if (!retry || view.children.some(node => ['Curious Together results', 'Never Have I Ever results'].includes(node.textContent))) throw new Error(`${type}: results revealed before partner submitted`);
        if (view.children.some(node => ['Start another round', 'Choose a different game'].includes(node.textContent))) {
            throw new Error(`${type}: next-round options appeared before partner submitted`);
        }
        context.window.attachOpennessComparison();
        await flush();
        if (view.children.some(node => ['Start another round', 'Choose a different game'].includes(node.textContent))) {
            throw new Error(`${type}: next-round options appeared on the resumed waiting screen`);
        }
        values['compareFirst/sessions/session/answers/partner'] = type === 'experience' ? 'NNH' + 'H'.repeat(count - 4) + 'N'
            : type === 'sexual-v3' ? 'O'.repeat(count - 2) + 'mM' : 'O'.repeat(count - 1) + 'M';
        await retry();
        const sections = view.children.filter(node => node.tag === 'details');
        const title = type === 'experience' ? 'Never Have I Ever results' : 'Curious Together results';
        if (!view.children.some(node => node.tag === 'h2' && node.textContent === title)) throw new Error(`${type}: incorrect results title`);
        if (view.children[1]?.textContent !== 'Start another round'
            || view.children[2]?.textContent !== 'Choose a different game') {
            throw new Error(`${type}: next-round options are not at the top of the results`);
        }
        const firstGroup = type === 'experience' ? 'Both have' : 'Matching yes';
        const finalGroup = type === 'experience' ? 'Not shared (2)' : 'Not for me (1)';
        const sameRoleCount = ['sexual-v3', 'relationship'].includes(type)
            ? Number(sections.find(section => section.children[0].textContent.startsWith('Same role yes ('))?.children[0].textContent.match(/\d+/)[0])
            : 0;
        const firstCount = type === 'experience' ? count - 4 : count - (type === 'sexual-v3' ? 2 : 1) - sameRoleCount;
        const questionBank = ['sexual-v2', 'sexual-v3'].includes(type) ? legacy['sexual-v2'] : bank[type];
        if (type === 'sexual-v3') {
            const sameRole = sections.find(section => section.children[0].textContent.startsWith('Same role yes ('));
            const roles = sections.find(section => section.children[0].textContent.startsWith('Complementary roles ('));
            if (!sameRole?.children.some(node => node.textContent.includes('Giving your partner oral sex'))
                || !roles?.children.some(node => node.textContent.includes('You: Giving your partner oral sex; partner: Receiving oral sex'))) {
                throw new Error('directional answers were not compared with the opposite role');
            }
        }
        if (!sections.some(section => section.children[0].textContent === `${firstGroup} (${firstCount})`)
            || !sections.some(section => section.children[0].textContent === finalGroup
                && section.children.some(node => node.textContent.includes(questionBank[count - 1].prompt)
                    && node.textContent.includes(type === 'experience' ? 'You: Prefer not to say; partner: I haven’t'
                        : type === 'sexual-v3' ? 'You: Not for me (Fantasy); partner: Maybe' : 'You: Not for me; partner: Maybe')))
            || (type === 'sexual-v3' && !sections.some(section => section.children[0].textContent === 'Fantasies (3)'
                && section.children.some(node => node.textContent.includes('partner: Maybe (Fantasy)'))
                && section.children.some(node => node.textContent.includes('You: Not for me (Fantasy)'))))
            || (type === 'experience' && !['Neither has (1)', 'Different experiences (1)'].every(group =>
                sections.some(section => section.children[0].textContent === group)))) {
            throw new Error(`${type}: final answer was not correctly classified`);
        }
        const resultSection = index => sections.find(section => section.children.some(node =>
            node.tag === 'p' && node.textContent.includes(questionBank[index].prompt)));
        const resultRow = index => {
            const section = resultSection(index);
            const promptIndex = section?.children.findIndex(node =>
                node.tag === 'p' && node.textContent.includes(questionBank[index].prompt));
            return section && { section, promptIndex, followUp: section.children[promptIndex + 1] };
        };
        if (type === 'experience') {
            const bothHave = resultRow(3);
            const different = resultRow(1);
            const notShared = resultRow(2);
            if (bothHave?.followUp?.className !== 'comparison-discussion'
                || different?.followUp?.className !== 'comparison-discussion'
                || notShared?.followUp?.className === 'comparison-discussion') {
                throw new Error('Follow-up prompts were not offered only for shareable answer combinations');
            }
            const disclosure = different.followUp;
            const initialPrompt = disclosure.children.find(node => node.className === 'comparison-discussion-prompt')?.textContent;
            const another = disclosure.children.find(node => node.tag === 'button' && node.textContent === 'Another prompt');
            if (!initialPrompt || !initialPrompt.includes('move on') || !another) {
                throw new Error('Different-experience follow-up did not offer an optional conversation prompt');
            }
            await another.onclick();
            if (disclosure.children.find(node => node.className === 'comparison-discussion-prompt').textContent === initialPrompt) {
                throw new Error('Another prompt did not change the follow-up');
            }
            const neither = resultRow(0)?.followUp;
            if (!neither?.children.find(node => node.className === 'comparison-discussion-prompt')?.textContent.includes('no expectation or plan')) {
                throw new Error('Neither-has follow-up implied interest or a plan');
            }
        } else if (sections.some(section => section.children.some(node => node.className === 'comparison-discussion'))) {
            throw new Error('Curious Together unexpectedly showed Never Have I Ever follow-ups');
        }
        let nextType;
        let chooserOpened = false;
        context.window.openCompareFirstSetup = experience => { nextType = experience; };
        context.window.openRoundGameChooser = () => { chooserOpened = true; };
        click('Start another round');
        click('Choose a different game');
        if (nextType !== (type === 'experience') || !chooserOpened) {
            throw new Error(`${type}: next-round options did not open the correct setup`);
        }
    }
});

check('current comparison games show next-round choices only in results', async () => {
    const bank = comparisonBank();
    for (const experience of [false, true]) {
        const type = experience ? 'experience-v4' : 'relationship-v2';
        const meta = { type, length: 1, seed: 1 };
        if (experience) meta.selection = bank.experience[0].id;
        const values = {
            'compareFirst/sessions/current/type': type,
            'compareFirst/history/current': meta,
            'members/partner': 'partner'
        };
        let retry;
        class Node {
            constructor(tag) {
                this.tag = tag; this.children = [];
                this.classList = { add() {}, remove() {} };
            }
            append(...nodes) { this.children.push(...nodes); nodes.forEach(node => { node.parentNode = this; }); }
            appendChild(node) { this.append(node); }
            replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
            setAttribute() {}
            addEventListener() {}
            dispatchEvent() {}
            querySelector() { return null; }
        }
        const view = new Node('section');
        const room = { child: path => ({
            once: async () => ({ val: () => values[path] ?? null, exists: () => values[path] != null }),
            set: async value => { values[path] = value; },
            on: (event, listener) => { if (path === 'compareFirst/current') listener({ val: () => 'current' }); },
            off() {}
        }) };
        const storage = new Map();
        const context = vm.createContext({
            window: { roomRef: room, currentRoomRole: 'host', firebase: { auth: () => ({ currentUser: { uid: 'host' } }) } },
            document: { body: new Node('body'), getElementById: id => id === 'compareFirstView' ? view : null,
                querySelector: () => null, createElement: tag => new Node(tag), createTextNode: text => ({ textContent: text }) },
            localStorage: { setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
            readStoredValue: (key, fallback) => storage.get(key) ?? fallback,
            fetch: fetchComparisonBank,
            setTimeout: fn => { retry = fn; return 1; }, clearTimeout() {},
            Event: class {}, isSeatedRoomMember: () => true, partnerConnected: true,
            console, showHomeView() {}, showToast() {}
        });
        vm.runInContext(fs.readFileSync('js/compare-first.js', 'utf8'), context);
        const flush = () => new Promise(resolve => setImmediate(resolve));
        const click = label => {
            const node = view.children.find(child => child.tag === 'button' && child.textContent === label);
            if (!node) throw new Error(`${type}: missing ${label}`);
            return node.onclick();
        };
        context.window.attachOpennessComparison();
        await flush();
        click(experience ? 'I have' : 'Yes');
        await click('Submit answers');
        await flush();
        if (view.children.some(node => ['Start another round', 'Choose a different game'].includes(node.textContent))) {
            throw new Error(`${type}: waiting screen showed next-round options`);
        }
        const staleRetry = retry;
        context.window.openCompareFirstSetup(experience);
        await flush();
        await staleRetry();
        if (view.children[0]?.textContent !== (experience ? 'Never Have I Ever' : 'Curious Together')) {
            throw new Error(`${type}: a delayed results update replaced the new setup`);
        }
        values['compareFirst/sessions/current/answers/partner'] = experience ? 'H' : 'O';
        context.window.attachOpennessComparison();
        await flush();
        await retry();
        if (view.children[1]?.textContent !== 'Start another round'
            || view.children[2]?.textContent !== 'Choose a different game') {
            throw new Error(`${type}: results actions are not immediately visible`);
        }
        let chooserOpened = false;
        context.window.openRoundGameChooser = () => { chooserOpened = true; };
        click('Choose a different game');
        if (!chooserOpened) throw new Error(`${type}: different-game action did not open the chooser`);
    }
});
const requiredTokens = [
    'id="cardPrompt"',
    'id="progressIndicator"',
    'class="desktop-sidebar"',
    'id="qodQuestion"',
    'id="exploreAllBtn"',
    'id="homeNavBtn"',
    'id="exploreView"',
    'id="exploreYouGetMeBtn"',
    'id="appNavSettings"',
    'id="guessMeSetupModal"',
    'id="guessMeView"'
];
requiredTokens.forEach(tok => check(`index.html contains ${tok}`, () => {
    if (!html.includes(tok)) throw new Error('missing');
}));

check('remove unfinished You Get Me placeholder', () => {
    if (html.includes('Gameplay (answer / predict / reveal) arrives in the next stage.')) {
        throw new Error('unfinished gameplay placeholder remains');
    }
});

check('You Get Me setup has an accessible, touch-sized close control', () => {
    const modal = html.match(/<div class="modal-overlay hidden" id="guessMeSetupModal">([\s\S]*?)<\/div>\s*<\/div>/);
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    if (!modal || !modal[1].includes('class="modal-close"')
        || !modal[1].includes('aria-label="Close"')
        || !styles.includes('#guessMeSetupModal .modal-close {\n    display: inline-flex;\n    flex: 0 0 44px;')
        || !styles.includes('width: 44px;\n    min-width: 44px;\n    height: 44px;')) {
        throw new Error('You Get Me setup close control is missing or too small');
    }
    if (!styles.includes('background: var(--card-bg);')
        || !styles.includes('@media (min-width: 768px) {\n    .modal-overlay#guessMeSetupModal {\n        align-items: center;')) {
        throw new Error('You Get Me setup modal does not respect the theme or center on desktop');
    }
});

check('You Get Me setup keeps room actions visible while its choices scroll', () => {
    const modal = html.match(/<div class="modal-overlay hidden" id="guessMeSetupModal">([\s\S]*?)<\/section>/);
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    if (!modal || !modal[1].includes('class="guess-me-setup-content"')
        || !modal[1].includes('class="guess-me-setup-footer"')
        || !modal[1].includes('id="guessMeCreateRoomBtn"')
        || !modal[1].includes('id="guessMeJoinRoomBtn"')) {
        throw new Error('You Get Me setup does not separate scrollable choices from room actions');
    }
    if (!styles.includes('#guessMeSetupModal .guess-me-setup-content {\n    flex: 1 1 auto;\n    min-height: 0;\n    overflow-y: auto;')
        || !styles.includes('#guessMeSetupModal .guess-me-setup-footer {\n    flex: 0 0 auto;')
        || !styles.includes('--app-bottom-nav-height: 63px;')
        || !styles.includes('padding: 24px 20px calc(24px + var(--app-bottom-nav-height) + env(safe-area-inset-bottom, 0px));')) {
        throw new Error('You Get Me room actions are not kept outside the scrolling content');
    }
});

check('You Get Me lobby controls fit narrow screens and modal headers stay pinned', () => {
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    if (!styles.includes('#guessMeView .continue-card {\n    flex-wrap: wrap;')
        || !styles.includes('#guessMeView .continue-card > .btn-primary {\n    flex: 1 0 100%;')
        || !styles.includes('#guessMeView .round-builder-actions {\n    grid-template-columns: repeat(2, minmax(0, 1fr));')
        || !styles.includes('#playModeModal .round-builder-heading,\n#playerNamesModal .round-builder-heading {\n    position: sticky;')) {
        throw new Error('You Get Me controls can be squeezed or modal close controls can scroll out of view');
    }
});

check('You Get Me question cards remain stacked and wrap long answers', () => {
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const cardRule = styles.match(/#guessMeView > \.app-hero \{([^}]*)\}/);
    const optionsRule = styles.match(/#guessMeView \.guess-me-question-options button \{([^}]*)\}/);
    if (!cardRule?.[1].includes('flex-direction: column;')
        || !cardRule[1].includes('align-items: stretch;')
        || !optionsRule?.[1].includes('white-space: normal;')
        || !optionsRule[1].includes('overflow-wrap: anywhere;')
        || !optionsRule[1].includes('min-height: 48px;')
        || !logic.includes("qCard.className='app-hero guess-me-question-card'")
        || !logic.includes("opts.className = 'guess-me-question-options'")) {
        throw new Error('You Get Me question layout can become cramped or overflow');
    }
});

check('play mode choices stay reachable and dark mode uses a transparent logo', () => {
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    const serviceWorker = fs.readFileSync('sw.js', 'utf8');
    const playMode = html.match(/<div class="modal-overlay hidden" id="playModeModal">([\s\S]*?)<\/section>/);
    if (!playMode || !playMode[1].includes('class="play-mode-options"')
        || !playMode[1].includes('id="playModeSameDeviceBtn"')
        || !playMode[1].includes('id="playModePairedBtn"')
        || !styles.includes('#playModeModal .play-mode-options {\n    display: flex;')
        || !styles.includes('#playModeModal .play-mode-card {\n    gap: 0;')) {
        throw new Error('play-mode choices are not laid out as a compact, reachable group');
    }
    const overlayRule = styles.match(/\.modal-overlay#playModeModal,\s*\.modal-overlay#playerNamesModal,\s*\.modal-overlay#guessMeSetupModal[^{}]*\{([^}]*)\}/);
    const navigationRule = styles.match(/\.app-bottom-nav \{([^}]*)\}/);
    const overlayZIndex = Number(overlayRule?.[1].match(/z-index:\s*(\d+)/)?.[1]);
    const navigationZIndex = Number(navigationRule?.[1].match(/z-index:\s*(\d+)/)?.[1]);
    if (!overlayZIndex || !navigationZIndex || overlayZIndex <= navigationZIndex
        || !overlayRule[1].includes('z-index: 10020;')) {
        throw new Error('bottom navigation can cover modal actions');
    }
    if (!/body:not\(\.light-theme\) \.brand-logo-dark \{[^}]*display: inline-block;/.test(styles)
        || !html.includes('img/closer-logo-light.png')
        || !html.includes('img/closer-logo-dark.png')
        || !serviceWorker.includes('./img/closer-logo-light.png')
        || !serviceWorker.includes('./img/closer-logo-dark.png')) {
        throw new Error('dark mode is not using the transparent logo asset');
    }
});

check('home features six curated packs with an Explore link', () => {
    const section = html.match(/<section class="featured-experiences" id="featuredExperiences">([\s\S]*?)<\/section>/);
    if (!section) throw new Error('featured pack section is missing');
    const packs = section[1].match(/class="experience-card pack-card"/g) || [];
    if (packs.length !== 6) throw new Error(`expected 6 featured packs, found ${packs.length}`);
    if (!section[1].includes('<h2>Find your moment</h2>') || !section[1].includes('<div class="experience-list">')) {
        throw new Error('section heading or curated packs are missing from the shared section');
    }
    if (!section[1].includes('id="seeMoreExperiencesBtn"') || !section[1].includes('onclick="showExploreView()"')) {
        throw new Error('See more button is missing');
    }
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    if (!styles.includes('#homeView #featuredExperiences {')
        || !styles.includes('body:not(.light-theme) #homeView #featuredExperiences {')) {
        throw new Error('Find your moment is not visually grouped with the curated pack cards');
    }
});

check('Explore shows every curated pack and mood shortcuts filter matching packs', () => {
    const app = fs.readFileSync('js/app.js', 'utf8');
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const curatedGrid = html.match(/<div class="pack-grid compact">([\s\S]*?)<\/div>/);
    const curatedPacks = curatedGrid?.[1].match(/class="pack-card"/g) || [];
    if (curatedPacks.length !== 22 || curatedPacks.length % 2 !== 0
        || !app.includes("document.querySelector('#curatedTab .pack-grid')")
        || !app.includes("packsClone.className = 'pack-grid compact explore-curated-grid'")
        || !app.includes("document.querySelectorAll('#curatedTab .pack-card, #exploreContent .pack-card')")
        || html.includes('explore-pack-actions')
        || !app.includes("if (moodFilters) packsSection.appendChild(moodFilters);")
        || app.includes('const moodClone = homeMoodSection.cloneNode(true);')) {
        throw new Error(`Explore does not include every curated pack (found ${curatedPacks.length})`);
    }
    const packSelectionHelper = logic.match(/function getCuratedPackSelection\(key\) \{[\s\S]*?\n\}/);
    const curatedKeys = [...curatedGrid[1].matchAll(/data-pack="([^"]+)"/g)].map(match => match[1]);
    const packSelections = packSelectionHelper && vm.runInNewContext(
        `${packSelectionHelper[0]}\n${JSON.stringify(curatedKeys)}.map(key => [key, getCuratedPackSelection(key)])`
    );
    if (!packSelections || packSelections.length !== curatedPacks.length
        || packSelections.some(([key, selection]) => key === 'escalation'
            ? selection !== null
            : !selection || !Array.isArray(selection.modules) || !selection.modules.length)) {
        throw new Error('one or more Explore packs do not have a playable selection');
    }
    const moodHelper = logic.match(/function getExploreMoodValues\(mood\) \{[\s\S]*?\n\}/);
    const moodGroups = moodHelper && vm.runInNewContext(`${moodHelper[0]}\n({ connection: getExploreMoodValues('connection'), playful: getExploreMoodValues('playful'), deep: getExploreMoodValues('deep'), intimacy: getExploreMoodValues('intimacy') })`);
    if (!moodGroups
        || moodGroups.connection.join(',') !== 'connection,reflective,tender'
        || moodGroups.playful.join(',') !== 'playful'
        || moodGroups.deep.join(',') !== 'deep,reflective'
        || moodGroups.intimacy.join(',') !== 'intimacy,romantic,spicy,passionate'
        || !app.includes("button.addEventListener('click', () => {\n            if (!button.closest('#exploreContent'))")) {
        throw new Error('home mood shortcuts do not filter the complete Explore pack list');
    }
});

check('home resume card has one concise prompt', () => {
    const section = html.match(/<section class="continue-card hidden" id="continueCard"[\s\S]*?<\/section>/);
    if (!section || section[0].includes('Pick up where you left off')
        || !section[0].includes('Continue your conversation')) {
        throw new Error('resume card repeats its prompt');
    }
});

check('mood section is grouped and its See all action opens Explore', () => {
    const home = html.match(/<section class="categories-section" id="homeMoodSection">([\s\S]*?)<\/section>/);
    const app = fs.readFileSync('js/app.js', 'utf8');
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    if (!home || !home[1].includes('id="exploreAllBtn"')
        || !home[1].includes('onclick="window.showExploreView()"')
        || !styles.includes('#homeMoodSection,\n#homeView #featuredExperiences {\n    padding: 14px;')) {
        throw new Error('home moods are not grouped or See all is not wired to Explore');
    }
    if (app.includes('const moodClone = homeMoodSection.cloneNode(true);')
        || !app.includes("if (moodFilters) packsSection.appendChild(moodFilters);")) {
        throw new Error('Explore mood shortcuts are not grouped with the curated packs');
    }
});

check('Explore links to You Get Me', () => {
    const explore = html.match(/<section class="continue-card explore-you-get-me"[\s\S]*?<\/section>/);
    if (!explore || !explore[0].includes('id="exploreYouGetMeBtn"')
        || !explore[0].includes('onclick="window.openGuessMeSetup()"')) {
        throw new Error('You Get Me Explore action is not wired');
    }
});

check('bottom navigation uses Settings instead of a second Profile icon', () => {
    const nav = html.match(/<nav class="app-bottom-nav"[\s\S]*?<\/nav>/);
    if (!nav || !nav[0].includes('data-view="settings"') || !nav[0].includes('data-lucide="settings"')) {
        throw new Error('Settings gear is missing from bottom navigation');
    }
    if (nav[0].includes('>Profile</span>')) throw new Error('duplicate Profile navigation item remains');
    if (!fs.readFileSync('js/app.js', 'utf8').includes("document.getElementById('appNavSettings')?.addEventListener('click', () => {\n        dismissOverlaysForNavigation();\n        document.getElementById('toolsDrawerBtn')?.click();")) {
        throw new Error('Settings navigation is not wired to the settings drawer');
    }
});

check('drawer locks background and allows its content to scroll', () => {
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    const app = fs.readFileSync('js/app.js', 'utf8');
    if (!logic.includes("body.classList.add('drawer-open')") || !logic.includes('window.scrollTo(0, scrollY)')) {
        throw new Error('drawer background scroll lock/restore is missing');
    }
    if (!styles.includes('.drawer-content {\n    min-height: 0;')) {
        throw new Error('drawer content scroll area is missing min-height constraint');
    }
    if (!app.includes("if (drawer && !drawer.classList.contains('hidden')) {\n                closeDrawer();")) {
        throw new Error('Escape key does not release the drawer scroll lock');
    }
});

check('round builder gives the active tab its own bounded scroll area', () => {
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    const activeTabRule = styles.match(/\.round-tab-panel:not\(\.hidden\) \{([^}]*)\}/);
    const curatedTabRule = styles.match(/#curatedTab:not\(\.hidden\) \{([^}]*)\}/);
    const customTabRule = styles.match(/#customTab:not\(\.hidden\) \{([^}]*)\}/);
    const builderContentRule = styles.match(/\.round-builder-content \{([^}]*)\}/);
    const builderFooterRule = styles.match(/\.round-builder-footer \{([^}]*)\}/);
    const builderCardRule = styles.match(/\.round-builder-card \{([^}]*)\}/);
    if (!activeTabRule || !activeTabRule[1].includes('flex: 1 1 0;')
        || !activeTabRule[1].includes('min-height: 0;')) {
        throw new Error('active round-builder tab does not have a bounded scroll area');
    }
    if (!curatedTabRule || !curatedTabRule[1].includes('overflow-y: auto;')
        || !curatedTabRule[1].includes('-webkit-overflow-scrolling: touch;')) {
        throw new Error('curated packs do not have an independent scroll area');
    }
    if (!customTabRule || !customTabRule[1].includes('display: flex;')
        || !customTabRule[1].includes('flex-direction: column;')
        || !customTabRule[1].includes('overflow: hidden;')
        || !builderContentRule || !builderContentRule[1].includes('overflow-y: auto;')
        || !builderContentRule[1].includes('-webkit-overflow-scrolling: touch;')
        || !builderFooterRule || !builderFooterRule[1].includes('flex: 0 0 auto;')) {
        throw new Error('custom-deck filters do not scroll separately from their action footer');
    }
    if (!builderCardRule || !builderCardRule[1].includes('overflow: hidden;')
        || styles.includes('.round-builder-card .round-builder-content {\n    overflow-y: auto;')) {
        throw new Error('round builder still has nested scroll containers');
    }
    const modalRule = styles.match(/\.modal-overlay \{([^}]*)\}/);
    const navigationRule = styles.match(/\.app-bottom-nav \{([^}]*)\}/);
    const modalZ = modalRule?.[1].match(/z-index:\s*(\d+)/)?.[1];
    const navigationZ = navigationRule?.[1].match(/z-index:\s*(\d+)/)?.[1];
    if (!modalZ || !navigationZ || Number(navigationZ) <= Number(modalZ)) {
        throw new Error('bottom navigation is not clickable above modal overlays');
    }
});

check('round builder start action is available on curated tab', () => {
    const app = fs.readFileSync('js/app.js', 'utf8');
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    const customTabStart = html.indexOf('<div class="round-tab-panel hidden" id="customTab">');
    const footerStart = html.indexOf('<div class="round-builder-footer">', customTabStart);
    const customTabClosedBeforeFooter = html.slice(customTabStart, footerStart).trimEnd().endsWith('</div>');
    if (customTabStart < 0 || footerStart < 0 || !customTabClosedBeforeFooter
        || !html.includes("document.getElementById('saveCustomDeckBtn').classList.add('hidden')")
        || !html.includes("document.getElementById('saveCustomDeckBtn').classList.remove('hidden')")
        || !app.includes("document.getElementById('saveCustomDeckBtn')?.classList.toggle('hidden', target !== 'custom')")
        || !logic.includes("document.getElementById('saveCustomDeckBtn')?.classList.add('hidden')")
        || !styles.includes('#roundBuilderModal .round-builder-actions.single-action {\n    grid-template-columns: minmax(0, 1fr);')
        || !styles.includes('#roundBuilderModal .round-builder-actions.single-action button {\n    width: 100%;')) {
        throw new Error('round builder actions are hidden or misleading on the curated tab');
    }
});

check('bottom navigation closes open overlays before navigating', () => {
    const app = fs.readFileSync('js/app.js', 'utf8');
    const navigation = app.match(/const dismissOverlaysForNavigation = \(\) => \{([\s\S]*?)\n    \};/);
    if (!navigation || !navigation[1].includes("document.querySelectorAll('.modal-overlay:not(.hidden)')")
        || !navigation[1].includes('setModalOpen(modal, false)')
        || !navigation[1].includes('closeDrawer()')
        || !navigation[1].includes('pendingGameStart = null;')) {
        throw new Error('navigation does not close modal/drawer state before routing');
    }
    const navBindings = app.match(/document\.getElementById\('exploreNavBtn'\).*?const filterExploreCards = \(\) => \{/s);
    if (!navBindings || (navBindings[0].match(/dismissOverlaysForNavigation\(\);/g) || []).length !== 6) {
        throw new Error('one or more bottom-navigation actions do not dismiss open overlays');
    }
});

check('Explore and card browser controls clear the fixed bottom navigation', () => {
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    if (!styles.includes('padding: 16px 18px calc(var(--app-bottom-nav-height) + 48px + env(safe-area-inset-bottom, 0px));')
        || !styles.includes('padding: calc(16px + env(safe-area-inset-top, 0px)) 18px calc(var(--app-bottom-nav-height) + 24px + env(safe-area-inset-bottom, 0px));')) {
        throw new Error('page and drawer scrolling do not reserve enough space above the fixed bottom navigation');
    }
});

check('paired pack selection remains in the connected round builder until the host starts', () => {
    const app = fs.readFileSync('js/app.js', 'utf8');
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const builderPackSelection = app.match(/if \(btn\.closest\('#curatedTab'\)\) \{([\s\S]*?)\n            \}\n            startPackByKey/);
    const pairedStart = logic.match(/addChoice\('Conversation pack'[^\n]*\n([\s\S]*?)\n        \}, true\);/);
    if (!builderPackSelection
        || !builderPackSelection[1].includes('applyPack(packKey);')
        || !builderPackSelection[1].includes('updateRoundMatchCount();')
        || builderPackSelection[1].includes('startPackByKey(')
        || !app.includes("document.querySelector('.round-tab[data-tab=\"custom\"]')?.addEventListener('click'")
        || !pairedStart
        || !pairedStart[1].includes('openRoundBuilder();')
        || !pairedStart[1].includes('if (pendingPack) pendingPack.click();')
        || !pairedStart[1].includes('window.pendingPackKey = null;')) {
        throw new Error('paired pack selection restarts mode selection or loses the selected pack before starting');
    }
});

check('card browser includes searchable deck, type, and category filters without intensity', () => {
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    const browser = logic.match(/function renderCardBrowserDrawerContent\(content, initialView = 'list'\) \{([\s\S]*?)\n\}/);
    if (!browser
        || !browser[1].includes('cardBrowserModuleFilter')
        || browser[1].includes('cardBrowserIntensityFilter')
        || !browser[1].includes('cardBrowserTypeFilter')
        || !browser[1].includes('cardBrowserCategoryFilter')
        || !browser[1].includes("checkbox.type = 'checkbox'")
        || !browser[1].includes('const selectedCategories = new Set()')
        || !browser[1].includes('selectedCategories.has(String(card.category || \'General\'))')
        || !browser[1].includes('selectedCategories.clear()')
        || !browser[1].includes('clearFiltersButton.addEventListener')
        || !styles.includes('.card-browser-filters {')
        || !styles.includes('.card-browser-category-list {')
        || !styles.includes('max-height: 190px;')
        || !styles.includes('.card-browser-filter select {')) {
        throw new Error('card browser category checkboxes are missing or do not filter results');
    }
});

check('card browser loads explicit cards after age confirmation', async () => {
    class TestElement {
        constructor(tagName = 'div') {
            this.tagName = tagName;
            this.children = [];
            this.attributes = {};
            this.listeners = {};
            this.classList = { add() {}, remove() {}, toggle() {} };
            this.dataset = {};
            this.style = {};
            this.isConnected = true;
            this.value = '';
            this.textContent = '';
        }
        append(...elements) {
            elements.forEach(element => {
                if (this.tagName === 'select' && this.children.length === 0) this.value = element.value;
                this.children.push(element);
            });
        }
        appendChild(element) {
            if (this.tagName === 'select' && this.children.length === 0) this.value = element.value;
            this.children.push(element);
        }
        replaceChildren(...elements) { this.children = elements; }
        setAttribute(name, value) { this.attributes[name] = value; }
        addEventListener(type, callback) {
            (this.listeners[type] ||= []).push(callback);
        }
        dispatch(type) {
            return this.listeners[type]?.map(callback => callback({ target: this, currentTarget: this })).at(-1);
        }
    }

    const stored = new Map();
    const storage = {
        getItem: key => stored.get(key) ?? null,
        setItem: (key, value) => stored.set(key, value),
        removeItem: key => stored.delete(key)
    };
    const ageGate = new TestElement();
    let ageGateOpened = false;
    const context = vm.createContext({
        window: { localStorage: storage, sessionStorage: storage },
        localStorage: storage,
        sessionStorage: storage,
        document: {
            createElement: tagName => new TestElement(tagName),
            getElementById: id => id === 'explicitAgeGate' ? ageGate : null
        },
        fetch: async () => ({
            ok: true,
            json: async () => ({
                cards: [{ id: 'explicit-test-card', module: 'explicit', pillar: 'afterhours', category: 'Test', intensity: 1, prompt: 'Explicit card prompt?' }]
            })
        }),
        console: { error() {}, warn() {}, log() {} }
    });
    vm.runInContext(fs.readFileSync('js/app-state.js', 'utf8'), context);
    vm.runInContext(fs.readFileSync('js/app-logic.js', 'utf8'), context);
    context.setModalOpen = (_modal, open) => { ageGateOpened = open; };
    const content = new TestElement();
    context.renderCardBrowserDrawerContent(content);

    const findById = (element, id) => {
        if (element.id === id) return element;
        for (const child of element.children) {
            const found = findById(child, id);
            if (found) return found;
        }
        return null;
    };
    const moduleFilter = findById(content, 'cardBrowserModuleFilter');
    moduleFilter.value = 'explicit';
    await moduleFilter.dispatch('change');
    if (!ageGateOpened || moduleFilter.value !== 'all') {
        throw new Error('explicit card access was not guarded by age confirmation');
    }

    storage.setItem('closer_explicit_age_confirmed', 'true');
    const loaded = await context.loadExplicitCards();
    context.resumeExplicitCardBrowserFilter(loaded);
    const resultCount = content.children.find(child => child.className === 'card-browser-count');
    if (!loaded || !resultCount?.textContent.includes('1 card found.')
        || vm.runInContext('masterDatabase.length', context) !== 1) {
        throw new Error('explicit cards were not loaded and displayed after confirmation');
    }
    const app = fs.readFileSync('js/app.js', 'utf8');
    if (!app.includes('if (resumeExplicitCardBrowserFilter()) return;')
        || !app.includes('cancelExplicitCardBrowserFilter();')) {
        throw new Error('the age confirmation actions do not resume or cancel the pending browser filter');
    }
});

check('game controls include pause, edit, and end actions', () => {
    const response = html.match(/<div class="response-section hidden">([\s\S]*?)<\/div>\s*<div class="modal-overlay hidden" id="guessMeSetupModal">/);
    const app = fs.readFileSync('js/app.js', 'utf8');
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    if (!response || !response[1].includes('id="pauseGameBtn"')
        || !response[1].includes('id="editRoundBtn"')
        || !response[1].includes('id="quitGameBtn"')
        || !response[1].includes('aria-label="End conversation"')
        || !app.includes("getElementById('pauseGameBtn')?.addEventListener('click', pauseConversation)")
        || !app.includes('openRoundBuilder(true)')
        || !logic.includes('function pauseConversation()')
        || !logic.includes('Conversation paused. Your place is saved.')) {
        throw new Error('in-game pause, edit, or end control is missing or not wired');
    }
    if (!logic.includes("isEditing ? 'Apply & restart round' : 'Start conversation'")
        || !logic.includes('Your current progress will be reset.')) {
        throw new Error('editing a round does not explain that it will restart');
    }
});

check('card prompt and game controls use compact mobile sizing', () => {
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    const prompt = styles.match(/\.card-prompt \{([^}]*)\}/);
    const compactLayout = styles.match(/@media \(max-width: 480px\) \{\s*body:not\(\.landing\) main:not\(\.hidden\) \{([\s\S]*?)\n\}/);
    if (!prompt?.[1].includes('clamp(1.15rem, 3.8vw, 1.5rem)')
        || !compactLayout?.[1].includes('.card-face')
        || !compactLayout[1].includes('min-height: 0;')
        || !compactLayout[1].includes('font-size: clamp(0.95rem, 3.8vw, 1.1rem)')
        || !compactLayout[1].includes('flex-shrink: 0;')
        || !styles.includes('width: min(100%, 560px);')
        || !styles.includes('.card-play-actions,\n.game-management-actions {')) {
        throw new Error('card text or mobile game controls remain oversized');
    }
});

check('starting a round resets the game view scroll position', () => {
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const gameView = logic.match(/function showGameView\(\) \{([^}]*)\}/);
    const roundSelection = logic.match(/function applyRoundSelection\(selection, questionCount = null\) \{([\s\S]*?)\n\}/);
    if (!gameView || !gameView[1].includes("if (!document.querySelector('.modal-overlay:not(.hidden)')) window.scrollTo(0, 0);")) {
        throw new Error('entering the game does not reset scroll when no modal is open');
    }
    if (!roundSelection || roundSelection[1].indexOf('closeRoundBuilder();') > roundSelection[1].indexOf('showGameView();')) {
        throw new Error('round builder restores the previous page scroll after starting the game');
    }
});

check('exhausted decks do not silently replay previously played cards', () => {
    const storage = { getItem: () => null, setItem() {}, removeItem() {} };
    const context = vm.createContext({
        window: { localStorage: storage, sessionStorage: storage },
        localStorage: storage, sessionStorage: storage,
        document: { body: { dataset: {} }, getElementById: () => null, querySelectorAll: () => [] },
        console
    });
    vm.runInContext(fs.readFileSync('js/app-state.js', 'utf8'), context);
    vm.runInContext(fs.readFileSync('js/app-logic.js', 'utf8'), context);
    vm.runInContext(`
        getFilteredCards = () => [{ id: 'one', category: 'Test', intensity: 1 }];
        playedCardIds.add('one');
        rebuildUnspentDeck();
    `, context);
    if (vm.runInContext('unspentDeck.length', context) !== 0) throw new Error('played card was replayed without permission');
    vm.runInContext('rebuildUnspentDeck(true)', context);
    if (vm.runInContext('unspentDeck[0]?.id', context) !== 'one') throw new Error('explicit replay did not include played cards');
});

check('rounds mix intensities without progression while preserving legacy After Hours classification', () => {
    const storage = { getItem: () => null, setItem() {}, removeItem() {} };
    const context = vm.createContext({
        window: { localStorage: storage, sessionStorage: storage },
        localStorage: storage, sessionStorage: storage,
        document: { body: { dataset: {} }, getElementById: () => null, querySelectorAll: () => [] },
        console
    });
    vm.runInContext(fs.readFileSync('js/app-state.js', 'utf8'), context);
    vm.runInContext(fs.readFileSync('js/app-logic.js', 'utf8'), context);
    vm.runInContext(`
        Math.random = () => 0.999;
        masterDatabase = [
            { id: 'four', pillar: 'closer', module: 'life', category: 'Trust', intensity: 4 },
            { id: 'one', pillar: 'closer', module: 'life', category: 'Trust', intensity: 1 },
            { id: 'three', pillar: 'closer', module: 'life', category: 'Other', intensity: 3 },
            { id: 'two', pillar: 'closer', module: 'life', category: 'Other', intensity: 2 }
        ];
        activePillars = ['closer'];
        activeMood = 'all';
        activeIntensity = '1';
        rebuildUnspentDeck();
    `, context);
    if (vm.runInContext("unspentDeck.map(card => card.id).join(',')", context) !== 'four,three,one,two') {
        throw new Error('ordinary deck filtered by intensity or failed to separate categories');
    }
    if (vm.runInContext("buildProgressiveDeck(4, ['closer']).map(card => card.id).join(',')", context) !== 'four,one,three,two') {
        throw new Error('Slow Burn sorted or excluded cards by intensity');
    }
    if (vm.runInContext("getMood(masterDatabase[0]) !== getMood(masterDatabase[1])", context)) {
        throw new Error('intensity changed mood for otherwise matching cards');
    }
    if (vm.runInContext("getPillar({ module: 'sexuality', intensity: 3 })", context) !== 'afterhours') {
        throw new Error('legacy After Hours classification changed');
    }
});

check('Slow Burn finishes its selected deck and gates the optional After Hours phase', async () => {
    const values = new Map();
    const storage = {
        getItem: key => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value),
        removeItem: key => values.delete(key)
    };
    const prompt = { style: {}, append() {}, innerHTML: '' };
    const context = vm.createContext({
        window: { localStorage: storage, sessionStorage: storage },
        localStorage: storage, sessionStorage: storage,
        document: {
            body: { dataset: { pack: 'escalation' } },
            getElementById: id => id === 'cardPrompt' ? prompt : null,
            createElement: () => ({ style: {} })
        },
        confirm: () => false,
        console
    });
    vm.runInContext(fs.readFileSync('js/app-state.js', 'utf8'), context);
    vm.runInContext(fs.readFileSync('js/app-logic.js', 'utf8'), context);
    vm.runInContext(`
        masterDatabase = [{ id: 'remaining' }];
        progressiveMode = true;
        progressivePhase = 'nonexplicit';
        unspentDeck = [];
        rebuildUnspentDeck = () => { throw new Error('Slow Burn refilled after its selected cards'); };
        stopModeTimer = () => {};
        drawNextCard();
        loadExplicitCards = async () => { globalThis.loaded = true; return true; };
        openPlayModeModal = () => { globalThis.opened = true; };
        showToast = message => { globalThis.notice = message; };
    `, context);
    context.window.roomRef = {};
    await context.startProgressiveExplicit();
    if (!context.notice || context.loaded || context.opened) throw new Error('Slow Burn started in a paired room');
    context.window.roomRef = null;
    await context.startProgressiveExplicit();
    if (context.loaded || context.opened) throw new Error('After Hours started without age confirmation');
    context.confirm = () => true;
    await context.startProgressiveExplicit();
    if (!context.loaded || !context.opened || !context.hasExplicitAgeConfirmation()) {
        throw new Error('confirmed After Hours did not load before starting');
    }
});

check('shared round skips do not repeat and alternating players finish the same deck', async () => {
    const cards = ['a', 'b', 'c', 'd', 'e'].map(id => ({
        id, prompt: `Question ${id}`, module: 'life', category: 'Test', intensity: 1
    }));
    const deck = { id: 'round-1', ids: ['a', 'b', 'c', 'd', 'e'] };
    const payloads = [];
    const publishedDecks = [];
    const completions = [];
    function player() {
        const values = new Map();
        const storage = {
            getItem: key => values.get(key) ?? null,
            setItem: (key, value) => values.set(key, value),
            removeItem: key => values.delete(key)
        };
        const roomRef = {
            child(path) {
                if (path === 'roundDeck') return {
                    once: async () => ({ val: () => deck }),
                    set: async value => { publishedDecks.push(value); }
                };
                return {
                    set: async value => { if (path === 'activeCard') payloads.push(value); },
                    transaction: async update => {
                        const current = payloads.at(-1);
                        const value = update(current);
                        if (value) completions.push(value);
                        if (update({ ...current, roundId: 'newer-round' }) !== undefined) throw new Error('Completion replaced a newer round');
                        return { committed: Boolean(value) };
                    }
                };
            }
        };
        const prompt = { style: {}, children: [], append(...items) { this.children.push(...items); }, set innerHTML(value) { this.children = []; } };
        const context = vm.createContext({
            window: { localStorage: storage, sessionStorage: storage, roomRef,
                firebase: { auth: () => ({ currentUser: { uid: 'guest' } }) } },
            localStorage: storage, sessionStorage: storage,
            document: {
                body: { dataset: {} },
                getElementById: id => id === 'cardPrompt' ? prompt : null,
                querySelectorAll: () => [],
                createElement: () => ({ style: {}, classList: { add() {}, remove() {} } })
            },
            console,
            testCards: cards,
            testPrompt: prompt
        });
        vm.runInContext(fs.readFileSync('js/app-state.js', 'utf8'), context);
        vm.runInContext(fs.readFileSync('js/app-logic.js', 'utf8'), context);
        vm.runInContext(`
            masterDatabase = testCards;
            isSeatedRoomMember = () => true;
            canCurrentUserAdvanceCard = () => true;
            renderCard = () => {};
            markCardPlayed = () => {};
            updateCompareFirstControls = () => {};
            updateCardProgressSlider = () => {};
            stopModeTimer = () => {};
            showGameView = () => {};
            createCardRoundId = () => 'card-round';
        `, context);
        return context;
    }

    const host = player();
    const guest = player();
    vm.runInContext("unspentDeck = [...testCards]; sharedDeckRound = { id: 'round-1', total: 5 };", host);
    host.drawNextCard();
    if (payloads.at(-1).id !== 'e' || payloads.at(-1).deckIndex !== 1) throw new Error('host did not draw first shared card');
    const receive = async player => {
        player.testLastCard = payloads.at(-1);
        await player.adoptSharedRoundDeck(player.testLastCard);
        vm.runInContext('currentCard = testLastCard', player);
    };
    await receive(guest);
    guest.advanceCard(true);
    if (payloads.at(-1).id !== 'd' || payloads.at(-1).deckIndex !== 2) throw new Error('passing did not advance to the next shared card');
    await receive(host);
    host.advanceCard(false);
    await receive(guest);
    guest.advanceCard(true);
    await receive(host);
    host.advanceCard(false);
    if (payloads.at(-1).id !== 'a' || payloads.at(-1).deckIndex !== 5) throw new Error('switching players repeated or skipped a card');
    await receive(guest);
    if (vm.runInContext('roundStats.played !== 5 || roundStats.passed !== 2', guest)) {
        throw new Error('shared progress did not include both players’ turns');
    }
    const rejoined = player();
    await receive(rejoined);
    if (vm.runInContext("roundStats.played !== 5 || roundStats.passed !== 2 || passedCardIds.join(',') !== 'e,c'", rejoined)) {
        throw new Error('rejoining did not restore shared progress and passes');
    }
    const explicitPayload = guest.buildSharedCardPayload({
        ...payloads.at(-1), module: 'explicit', prompt: 'private'
    });
    if (explicitPayload.prompt || explicitPayload.passedCardIds.join(',') !== 'e,c') {
        throw new Error('After Hours cards did not privately sync shared passes');
    }
    vm.runInContext("rebuildUnspentDeck = () => { throw new Error('shared round refilled'); };", guest);
    guest.advanceCard(true);
    if (vm.runInContext('currentCard !== null || unspentDeck.length !== 0', guest)) {
        throw new Error('shared round did not finish after the final pass');
    }
    if (payloads.map(card => card.id).join(',') !== 'e,d,c,b,a') throw new Error('shared cards repeated');
    if (completions.length !== 1 || completions[0].conversationComplete !== true || completions[0].deckRoundId !== 'round-1'
        || completions[0].startedBy !== 'guest' || completions[0].played !== 5 || completions[0].passed !== 3) {
        throw new Error('shared completion did not include all five cards and three passes');
    }
    if (!guest.testPrompt.children.some(element => element.textContent === 'You played 5 cards and passed 3.')) {
        throw new Error('conversation summary did not show the shared totals');
    }
    if (!guest.testPrompt.children.some(element => element.textContent === 'Start new conversation')
        || !guest.testPrompt.children.some(element => element.textContent === 'Choose a different game')) {
        throw new Error('conversation completion is missing next-round choices');
    }
    const replay = guest.testPrompt.children.find(element => element.textContent === 'Answer missed questions');
    if (!replay) throw new Error('missed-question replay is unavailable');
    await replay.onclick();
    const replayDeck = publishedDecks.at(-1);
    if (!replayDeck || replayDeck.ids.length !== 3 || !replayDeck.ids.includes('a') || !replayDeck.ids.includes('c') || !replayDeck.ids.includes('e')
        || payloads.at(-1).deckRoundId !== replayDeck.id || payloads.at(-1).deckIndex !== 1) {
        throw new Error('missed-question replay did not publish its new shared deck before drawing');
    }

    const first = player();
    const second = player();
    vm.runInContext("unspentDeck = [...testCards]; sharedDeckRound = { id: 'round-1', total: 5 };", first);
    first.drawNextCard();
    for (let index = 1; index <= 5; index++) {
        const advancing = index % 2 ? second : first;
        // Firebase omits empty arrays when returning a snapshot.
        if (payloads.at(-1).passedCardIds?.length === 0) delete payloads.at(-1).passedCardIds;
        await receive(advancing);
        advancing.advanceCard(false);
    }
    const completedWithoutPasses = completions.at(-1);
    if (completedWithoutPasses.played !== 5 || completedWithoutPasses.passed !== 0
        || !second.testPrompt.children.some(element => element.textContent === 'You played 5 cards and passed 0.')) {
        throw new Error('five-card conversation without passes did not show the correct shared total');
    }
});

check('custom deck play ignores unrelated filters and opens the game view', async () => {
    class TestElement {
        constructor() {
            this.children = [];
            this.dataset = {};
            this.attributes = {};
            this.classList = {
                add() {},
                remove() {},
                toggle() {}
            };
        }
        append(...elements) { this.children.push(...elements); }
        appendChild(element) { this.children.push(element); }
        replaceChildren(...elements) { this.children = elements; }
        setAttribute(name, value) { this.attributes[name] = value; }
    }

    const stored = new Map();
    const storage = {
        getItem: key => stored.get(key) ?? null,
        setItem: (key, value) => stored.set(key, value),
        removeItem: key => stored.delete(key)
    };
    const deckList = new TestElement();
    const exitButton = new TestElement();
    const body = { dataset: { pack: 'previous-pack' } };
    const events = [];
    const context = vm.createContext({
        window: { localStorage: storage, sessionStorage: storage },
        localStorage: storage,
        sessionStorage: storage,
        document: {
            body,
            createElement: () => new TestElement(),
            getElementById: id => ({ myDecksList: deckList, exitDeckModeBtn: exitButton }[id] || null),
            querySelectorAll: () => [],
            querySelector: () => null
        },
        console: { error() {}, warn() {}, log() {} }
    });
    vm.runInContext(fs.readFileSync('js/app-state.js', 'utf8'), context);
    vm.runInContext(fs.readFileSync('js/app-logic.js', 'utf8'), context);
    context.testCards = [
        { id: 'deck-card', module: 'explicit', category: 'After Hours', intensity: 3, promptStyle: 'question' },
        { id: 'other-card', module: 'spark', category: 'Playful', intensity: 1, promptStyle: 'question' }
    ];
    vm.runInContext(`
        masterDatabase = testCards;
        customDecks = [{ id: 'selected-deck', name: 'Selected', cardIds: ['deck-card'] }];
        activePillars = ['spark'];
        activeTopics = [];
        activeMood = 'deep';
        includeQuestions = false;
        favoritesOnly = true;
        activeGameMode = 'compare-first';
    `, context);
    context.recordEvent = event => events.push(event);
    vm.runInContext(`
        exitCompareFirstMode = () => { activeGameMode = 'classic'; };
        updateQuestionTypeSelection = () => {};
        updateActiveModulePresentation = () => {};
        closeDrawer = () => recordEvent('close');
        showGameView = () => recordEvent('show');
        drawNextCard = () => recordEvent('draw');
    `, context);

    context.renderMyDecks();
    const playButton = deckList.children[0].children[1].children[0];
    await playButton.onclick();

    const selectedIds = vm.runInContext('unspentDeck.map(card => card.id)', context);
    if (selectedIds.length !== 1 || selectedIds[0] !== 'deck-card') {
        throw new Error('deck cards were still filtered by unrelated round settings');
    }
    if (vm.runInContext('activeDeckId', context) !== 'selected-deck'
        || stored.get('closer_active_deck') !== 'selected-deck') {
        throw new Error('selected deck mode was not persisted');
    }
    if (vm.runInContext('activeMood', context) !== 'all'
        || vm.runInContext('favoritesOnly', context)
        || vm.runInContext('activeGameMode', context) !== 'classic'
        || body.dataset.pack !== undefined) {
        throw new Error('deck play did not clear incompatible round state');
    }
    if (events.join(',') !== 'draw,close,show') {
        throw new Error(`expected to draw, close the drawer, and show the game; got ${events.join(',')}`);
    }

    vm.runInContext("customDecks = [{ id: 'empty-deck', name: 'Empty', cardIds: [] }]; activeDeckId = null;", context);
    context.renderMyDecks();
    const emptyPlayButton = deckList.children[0].children[1].children[0];
    if (!emptyPlayButton.disabled || emptyPlayButton.textContent !== 'Add cards to play') {
        throw new Error('empty deck does not clearly disable its Play action');
    }
});

check('starting another round exits custom deck mode and saved decks honor mood', async () => {
    const stored = new Map([['closer_active_deck', 'old-deck']]);
    const storage = {
        getItem: key => stored.get(key) ?? null,
        setItem: (key, value) => stored.set(key, value),
        removeItem: key => stored.delete(key)
    };
    const context = vm.createContext({
        window: { localStorage: storage, sessionStorage: storage },
        localStorage: storage,
        sessionStorage: storage,
        document: {
            getElementById: () => null,
            querySelectorAll: () => [],
            querySelector: () => null
        },
        console: { error() {}, warn() {}, log() {} }
    });
    vm.runInContext(fs.readFileSync('js/app-state.js', 'utf8'), context);
    vm.runInContext(fs.readFileSync('js/app-logic.js', 'utf8'), context);
    context.testCards = [
        { id: 'spicy-card', module: 'explicit', category: 'After Hours', intensity: 3, promptStyle: 'question', mood: 'spicy' },
        { id: 'deep-card', module: 'explicit', category: 'After Hours', intensity: 2, promptStyle: 'question', mood: 'deep' }
    ];
    vm.runInContext(`
        masterDatabase = testCards;
        activeDeckId = 'old-deck';
        activeGameMode = 'classic';
    `, context);
    vm.runInContext(`
        updateQuestionTypeSelection = () => {};
        updateActiveModulePresentation = () => {};
        updateRoundSummary = () => {};
        rebuildUnspentDeck = () => {};
        drawNextCard = () => { currentCard = testCards[0]; };
        closeRoundBuilder = () => {};
        showGameView = () => {};
    `, context);

    const savedCards = context.getCardsForRoundSelection({
        modules: ['afterhours'],
        topics: null,
        mood: 'spicy',
        questions: true,
        activities: true,
        multipleChoice: true
    });
    if (savedCards.length !== 1 || savedCards[0].id !== 'spicy-card') {
        throw new Error('saved deck selection did not apply the selected mood');
    }
    const started = await context.applyRoundSelection({
        modules: ['spark'],
        topics: null,
        mood: 'all',
        questions: true,
        activities: true,
        multipleChoice: true
    });
    if (!started || vm.runInContext('activeDeckId', context) !== null
        || stored.has('closer_active_deck')) {
        throw new Error('starting a new round left the previous custom deck active');
    }
});

check('home resume card does not show a remaining-card count', () => {
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const homeView = logic.match(/function showHomeView\(\) \{([\s\S]*?)\n\}/);
    if (!homeView || homeView[1].includes('cards remaining') || homeView[1].includes('savedDeck.length')) {
        throw new Error('home resume card still displays the remaining-card count');
    }
});

check('landing and Explore typography use a restrained scale', () => {
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    const hero = styles.match(/#homeView \.app-hero-content h2 \{([^}]*)\}/);
    const explore = styles.match(/\.screen-heading h2 \{([^}]*)\}/);
    const packTitle = styles.match(/\.experience-content h3 \{([^}]*)\}/);
    const packDescription = styles.match(/\.experience-content p \{([^}]*)\}/);
    if (!styles.match(/body \{[^}]*font-size: 15px;/)
        || !hero?.[1].includes('clamp(1.65rem, 6.5vw, 2.1rem)')
        || !explore?.[1].includes('font-size: 1.375rem;')
        || !packTitle?.[1].includes('font-size: 0.88rem;')
        || !packDescription?.[1].includes('font-size: 0.75rem;')) {
        throw new Error('landing typography has not been reduced to the intended scale');
    }
});

check('history clearing requires confirmation before deleting data', () => {
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const app = fs.readFileSync('js/app.js', 'utf8');
    const gameHistory = logic.match(/clearBtn\.onclick = \(\) => \{([\s\S]*?)\n    \};/);
    const playHistory = app.match(/getElementById\('resetPlayHistoryBtn'\)\?\.addEventListener\('click', \(\) => \{([\s\S]*?)\n    \}\);/);
    if (!gameHistory || !gameHistory[1].includes("if (!confirm('Clear all game history saved on this device? This cannot be undone.')) return;")
        || gameHistory[1].indexOf('confirm(') > gameHistory[1].indexOf('gameHistory = []')) {
        throw new Error('game-history deletion is not guarded by confirmation');
    }
    if (!playHistory || !playHistory[1].includes("if (!confirm('Reset played-card history on this device and in your shared room? This cannot be undone.')) return;")
        || playHistory[1].indexOf('confirm(') > playHistory[1].indexOf('playedCardIds.clear()')) {
        throw new Error('played-card history reset is not guarded by confirmation');
    }
});

check('home shortcuts have dark-mode card styling', () => {
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    if (!styles.includes('body:not(.light-theme) .home-shortcut {')
        || !styles.includes('background: linear-gradient(140deg, var(--card-bg), var(--primary-soft));')) {
        throw new Error('home shortcuts do not adapt to dark mode');
    }
});

check('header uses the transparent logo with the same dimensions in both themes', () => {
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    const sharedLogoRule = styles.match(/\.brand-logo \{([^}]*)\}/);
    if (!sharedLogoRule || !sharedLogoRule[1].includes('height: 3.5rem;')
        || !sharedLogoRule[1].includes('width: 9rem;')
        || !sharedLogoRule[1].includes('object-fit: contain;')) {
        throw new Error('shared header logo sizing is missing');
    }
    if (styles.includes('body.light-theme .brand-logo')
        || styles.includes('body.light-theme .app-title')) {
        throw new Error('a theme-specific header logo size overrides the shared dimensions');
    }
    if (!html.includes('img/closer-logo-light.png')
        || !html.includes('img/closer-logo-dark.png')
        || !styles.includes('body:not(.light-theme) .brand-logo-dark')) {
        throw new Error('the transparent logo is not reused with a dark-mode treatment');
    }
    if (!styles.includes('@media (min-width: 1024px) {\n    body {\n        padding-left: 280px;\n    }\n    .top-bar .brand-block {\n        display: none;')) {
        throw new Error('desktop header duplicates the sidebar logo');
    }
});

check('desktop sidebar logo is centered and sized to use the brand area', () => {
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    const brandRule = styles.match(/\.sidebar-brand \{([^}]*)\}/);
    const logoRule = styles.match(/\.sidebar-brand \.brand-logo \{([^}]*)\}/);
    if (!brandRule || !brandRule[1].includes('display: flex;')
        || !brandRule[1].includes('justify-content: center;')) {
        throw new Error('desktop sidebar brand is not horizontally centered');
    }
    if (!logoRule || !logoRule[1].includes('height: 6rem;')
        || !logoRule[1].includes('width: 9rem;')) {
        throw new Error('desktop sidebar logo does not use the available brand space');
    }
});

check('You Get Me length and vibe selectors use spaced wrapping chip layouts', () => {
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    const chipsRule = styles.match(/\.round-builder-chips \{([^}]*)\}/);
    if (!chipsRule || !chipsRule[1].includes('display: flex;')
        || !chipsRule[1].includes('flex-wrap: wrap;')
        || !chipsRule[1].includes('gap: 8px;')) {
        throw new Error('You Get Me selector chips do not have a responsive spaced layout');
    }
});

check('Explore controls and cards have dark-mode styling', () => {
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    if (!styles.includes('body:not(.light-theme) .explore-search,')
        || !styles.includes('body:not(.light-theme) .explore-mood-filters .filter-chip:not(.active) {')
        || !styles.includes('body:not(.light-theme) #exploreContent .category-card,')
        || !styles.includes('body:not(.light-theme) #exploreContent .experience-card,')
        || !styles.includes('body:not(.light-theme) #exploreContent .explore-curated-grid .pack-card {')
        || !styles.includes('body:not(.light-theme) .app-bottom-nav {')) {
        throw new Error('Explore controls or cards do not adapt to dark mode');
    }
});

['js/app.js', 'js/app-logic.js', 'js/app-state.js'].forEach(f => check(`syntax ${f}`, () => {
    execSync(`node --check ${f}`, { stdio: 'pipe' });
}));

check('validate YGM-question-bank.json', () => {
    const d = JSON.parse(fs.readFileSync('YGM-question-bank.json', 'utf8'));
    if (d.count !== 440) throw new Error(`expected 440 questions, found ${d.count}`);
    if (!Array.isArray(d.questions) || d.questions.length !== 440) throw new Error('questions length');
    const ids = d.questions.map(q => q.id);
    if (new Set(ids).size !== ids.length) throw new Error('duplicate ids');
    if (d.questions.some(q => !Array.isArray(q.options) || q.options.length !== 4
        || q.options.some(option => typeof option !== 'string' || !option.trim())
        || typeof q.question !== 'string' || !q.question.trim())) throw new Error('invalid question or options');
    const listed = new Set(d.categories);
    const used = new Set(d.questions.map(q => q.category));
    if (listed.size !== d.categories.length) throw new Error('duplicate entries in categories list');
    const unlisted = [...used].filter(c => !listed.has(c));
    const unused = [...listed].filter(c => !used.has(c));
    if (unlisted.length || unused.length) {
        throw new Error(`categories list out of sync (unlisted: ${unlisted.join(', ') || 'none'}; unused: ${unused.join(', ') || 'none'})`);
    }
    const newCategories = ['support_stress', 'conflict_repair', 'values_future', 'vulnerability_growth'];
    if (newCategories.some(category => !d.categories.includes(category)
        || d.questions.filter(question => question.category === category).length !== 10)) {
        throw new Error('deeper relationship categories are missing or unbalanced');
    }
});

check('general question bank includes new life-stage and support topics', () => {
    const cards = JSON.parse(fs.readFileSync('cards.json', 'utf8')).cards;
    const additions = cards.filter(card => /^coverage-\d{3}$/.test(card.id));
    const expectedCategories = [
        'Family Planning & Reproductive Health',
        'Body Changes & Life Stages',
        'Access Needs & Neurodiversity',
        'Identity, Culture & Belonging',
        'Grief, Stress & Support',
        'Care Work & Shared Load'
    ];
    if (additions.length !== 30 || new Set(additions.map(card => card.id)).size !== 30) {
        throw new Error('expected 30 uniquely identified coverage cards');
    }
    if (expectedCategories.some(category => additions.filter(card => card.category === category).length !== 5)) {
        throw new Error('coverage categories should each have five questions');
    }
    const normalize = prompt => prompt.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    const existingPrompts = new Set(cards.filter(card => !additions.includes(card)).map(card => normalize(card.prompt)));
    if (additions.some(card => existingPrompts.has(normalize(card.prompt)))) {
        throw new Error('a coverage question duplicates an existing prompt');
    }
});

check('new kink conversation prompts stay in After Hours and match the reference', () => {
    const explicit = JSON.parse(fs.readFileSync('explicit-cards.json', 'utf8')).cards;
    const reference = JSON.parse(fs.readFileSync('questions-reference.json', 'utf8')).questions;
    const cards = explicit.filter(card => /^kink-conversation-0(0[4-9]|1[0-5])$/.test(card.id));
    if (cards.length !== 12 || new Set(cards.map(card => card.id)).size !== 12) {
        throw new Error('expected 12 uniquely identified kink conversation prompts');
    }
    for (const card of cards) {
        const entry = reference.find(item => item.id === card.id);
        if (card.module !== 'explicit' || card.pillar !== 'afterhours' || card.promptStyle !== 'question'
            || !entry || ['module', 'category', 'intensity', 'prompt', 'pillar'].some(key => entry[key] !== card[key])) {
            throw new Error(`${card.id} is missing from After Hours or differs from the reference`);
        }
    }
});

check('new story prompts use the right decks and match the reference', () => {
    const main = JSON.parse(fs.readFileSync('cards.json', 'utf8')).cards;
    const explicit = JSON.parse(fs.readFileSync('explicit-cards.json', 'utf8')).cards;
    const reference = JSON.parse(fs.readFileSync('questions-reference.json', 'utf8')).questions;
    const added = [...main.filter(card => card.id.startsWith('stories-conversation-')),
        ...explicit.filter(card => card.id.startsWith('stories-afterhours-'))];
    if (added.length !== 30 || added.filter(card => card.module === 'life').length !== 22
        || added.filter(card => card.module === 'explicit' && card.pillar === 'afterhours').length !== 8) {
        throw new Error('New conversation cards are missing or in the wrong deck');
    }
    for (const card of added) {
        const entry = reference.find(item => item.id === card.id);
        if (card.promptStyle !== 'question' || !entry
            || ['module', 'category', 'intensity', 'prompt', 'pillar'].some(key => entry[key] !== card[key])) {
            throw new Error(`${card.id} is missing from the reference or differs from its card`);
        }
    }
});

check('future and past conversation prompts match their reference entries', () => {
    const main = JSON.parse(fs.readFileSync('cards.json', 'utf8')).cards;
    const reference = JSON.parse(fs.readFileSync('questions-reference.json', 'utf8')).questions;
    const added = main.filter(card => card.id.startsWith('future-past-conversation-'));
    if (added.length !== 16 || added.some(card => card.module !== 'life'
        || !['spark', 'closer', 'together'].includes(card.pillar) || card.promptStyle !== 'question')) {
        throw new Error('Future and past conversation cards are missing or in the wrong deck');
    }
    for (const card of added) {
        const entry = reference.find(item => item.id === card.id);
        if (!entry || ['module', 'category', 'intensity', 'prompt', 'pillar'].some(key => entry[key] !== card[key])) {
            throw new Error(`${card.id} is missing from the reference or differs from its card`);
        }
    }
});

check('parenthood prompts remain in family categories and match the reference', () => {
    const main = JSON.parse(fs.readFileSync('cards.json', 'utf8')).cards;
    const reference = JSON.parse(fs.readFileSync('questions-reference.json', 'utf8')).questions;
    const cards = main.filter(card => card.id.startsWith('parenthood-conversation-'));
    if (cards.length !== 19 || cards.some(card => card.module !== 'life' || card.pillar !== 'together'
        || !['Family & Community', 'Family Planning & Reproductive Health'].includes(card.category)
        || card.promptStyle !== 'question')) {
        throw new Error('Parenthood questions are missing or in the wrong category');
    }
    for (const card of cards) {
        const entry = reference.find(item => item.id === card.id);
        if (!entry || ['module', 'category', 'intensity', 'prompt', 'pillar'].some(key => entry[key] !== card[key])) {
            throw new Error(`${card.id} is missing from the reference or differs from its card`);
        }
    }
});

check('personal needs prompts use conversation pillars and match the reference', () => {
    const main = JSON.parse(fs.readFileSync('cards.json', 'utf8')).cards;
    const reference = JSON.parse(fs.readFileSync('questions-reference.json', 'utf8')).questions;
    const cards = main.filter(card => card.id.startsWith('personal-needs-'));
    if (cards.length !== 23 || cards.some(card => card.module !== 'life'
        || !['spark', 'closer', 'together'].includes(card.pillar) || card.promptStyle !== 'question')) {
        throw new Error('Personal needs questions are missing or in the wrong deck');
    }
    for (const card of cards) {
        const entry = reference.find(item => item.id === card.id);
        if (!entry || ['module', 'category', 'intensity', 'prompt', 'pillar'].some(key => entry[key] !== card[key])) {
            throw new Error(`${card.id} is missing from the reference or differs from its card`);
        }
    }
});

check('intimate wants prompts stay in After Hours and match the reference', () => {
    const explicit = JSON.parse(fs.readFileSync('explicit-cards.json', 'utf8')).cards;
    const reference = JSON.parse(fs.readFileSync('questions-reference.json', 'utf8')).questions;
    const cards = explicit.filter(card => card.id.startsWith('wants-conversation-'));
    if (cards.length !== 7 || cards.some(card => card.module !== 'explicit'
        || card.pillar !== 'afterhours' || card.promptStyle !== 'question')) {
        throw new Error('Intimate wants questions are missing or in the wrong deck');
    }
    for (const card of cards) {
        const entry = reference.find(item => item.id === card.id);
        if (!entry || ['module', 'category', 'intensity', 'prompt', 'pillar'].some(key => entry[key] !== card[key])) {
            throw new Error(`${card.id} is missing from the reference or differs from its card`);
        }
    }
});

check('deck health: pillar sizes, story density, unique prompts and clean wording', () => {
    const main = JSON.parse(fs.readFileSync('cards.json', 'utf8')).cards;
    const explicit = JSON.parse(fs.readFileSync('explicit-cards.json', 'utf8')).cards;
    const all = [...main, ...explicit];
    const pillarOf = card => card.pillar || (card.module === 'explicit' ? 'afterhours' : 'closer');
    const minimums = { spark: 800, heat: 900, closer: 1000, together: 900, afterhours: 2000 };
    for (const [pillar, min] of Object.entries(minimums)) {
        const count = all.filter(card => pillarOf(card) === pillar).length;
        if (count < min) throw new Error(`${pillar} has ${count} cards, expected at least ${min}`);
    }
    const reference = JSON.parse(fs.readFileSync('questions-reference.json', 'utf8'));
    if (reference.total !== all.length || reference.questions.length !== all.length) {
        throw new Error('questions-reference.json is out of date; regenerate it from cards.json and explicit-cards.json');
    }
    const stories = main.filter(card => card.contextType === 'story').length;
    if (stories < 250) throw new Error(`only ${stories} story cards; expected at least 250`);
    const normalize = prompt => prompt.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    const seen = new Map();
    for (const card of all) {
        const key = normalize(card.prompt);
        if (seen.has(key)) throw new Error(`duplicate prompt in ${seen.get(key)} and ${card.id}`);
        seen.set(key, card.id);
        if (/\b(\w+) \1\b/i.test(card.prompt) && !/\b(that that|had had)\b/i.test(card.prompt)) {
            throw new Error(`repeated word in ${card.id}: ${card.prompt}`);
        }
    }
    const openers = new Map();
    for (const card of main) {
        const opener = normalize(card.prompt).split(' ').slice(0, 5).join(' ');
        openers.set(opener, (openers.get(opener) || 0) + 1);
    }
    for (const [opener, count] of openers) {
        if (count > 60) throw new Error(`prompt opener "${opener}" is used ${count} times; vary the wording`);
    }
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const storyTopics = [...logic.match(/const STORY_PACK_TOPICS = \[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
    for (const topic of storyTopics) {
        if (!main.some(card => `${pillarOf(card)}::${card.category}` === topic)) throw new Error(`Story Time topic has no cards: ${topic}`);
    }
    const followUps = main.filter(card => card.followUp !== undefined);
    if (followUps.length < 100) throw new Error('expected follow-up prompts on the story cards');
    if (followUps.some(card => typeof card.followUp !== 'string' || !card.followUp.trim() || card.followUp.length > 200)) {
        throw new Error('invalid followUp text');
    }
    if (new Set(followUps.map(card => card.followUp)).size !== followUps.length) throw new Error('followUp prompts must be unique per card');
    if (!/PACK_SIZE_MIN = 8;\s*const PACK_SIZE_MAX = 25;/.test(logic) || !logic.includes('getRandomPackSize(pool.length)') || !logic.includes('getUnplayedPackCards') || !logic.includes("You've covered this pack") || !logic.includes('estimateCardMinutes')) {
        throw new Error('packs should draw a random size with a time estimate');
    }
    const sizeHelper = logic.match(/function getRandomPackSize\(available = Infinity\) \{[\s\S]*?\n\}/);
    const sizes = sizeHelper && vm.runInNewContext(`const PACK_SIZE_MIN = 8; const PACK_SIZE_MAX = 25;\n${sizeHelper[0]}\nArray.from({ length: 400 }, () => getRandomPackSize()).concat([getRandomPackSize(3), getRandomPackSize(12)])`);
    if (!sizes || Math.max(...sizes) > 25 || Math.min(...sizes) < 3 || new Set(sizes).size < 10 || sizes[400] > 3 || sizes[401] > 12) {
        throw new Error('pack sizes must be random, capped at 25 and limited by available cards');
    }
    if (!html.includes('id="cardFollowUp"') || !logic.includes('card.followUp')) throw new Error('follow-up prompts are not rendered');
});

check('You Get Me selection filters by vibe and avoids duplicates', () => {
    const bank = JSON.parse(fs.readFileSync('YGM-question-bank.json', 'utf8')).questions;
    const categories = {
        mixed: null,
        playful: ['silly_ridiculous', 'everyday_personality', 'couple_fun', 'preferences_unexpected', 'travel', 'movies', 'food'],
        romantic: ['everyday_personality', 'couple_fun', 'preferences_unexpected', 'sweet_flirty', 'travel', 'food'],
        deep: ['everyday_personality', 'couple_fun', 'sweet_flirty', 'support_stress', 'conflict_repair', 'values_future', 'vulnerability_growth', 'fears']
    };
    const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    const context = vm.createContext({
        window: {},
        localStorage: storage,
        sessionStorage: storage,
        document: {},
        console
    });
    vm.runInContext(fs.readFileSync('js/app-state.js', 'utf8'), context);
    vm.runInContext(fs.readFileSync('js/app-logic.js', 'utf8'), context);
    context.window.ygmQuestionBank = bank;

    Object.entries(categories).forEach(([vibe, allowedCategories]) => {
        const selected = Array.from(context.window.pickGuessMeQuestions(100, vibe));
        if (selected.length !== 100) throw new Error(`${vibe} should return 100 questions`);
        if (new Set(selected).size !== selected.length) throw new Error(`${vibe} returned duplicate questions`);
        if (selected.some(id => {
            const question = bank.find(item => item.id === id);
            return !question || (allowedCategories && !allowedCategories.includes(question.category));
        })) throw new Error(`${vibe} returned a question outside its category`);
    });
    if (context.window.pickGuessMeQuestions(10, 'deep').length !== 10) throw new Error('deep selection count mismatch');
    const deepIds = Array.from(context.window.pickGuessMeQuestions(200, 'deep'));
    const deepCategories = new Set(deepIds.map(id => bank.find(item => item.id === id)?.category));
    for (const category of ['support_stress', 'conflict_repair', 'values_future', 'vulnerability_growth']) {
        if (!deepCategories.has(category)) throw new Error(`deep selection omitted ${category}`);
    }
    if (context.window.pickGuessMeQuestions(0, 'mixed').length !== 0) throw new Error('zero-length selection should be empty');
    let lengthInput = { value: '100' };
    context.document.getElementById = id => id === 'guessMeQuestionCount' ? lengthInput : null;
    context.document.querySelector = selector => selector === '#guessMeVibeChips .filter-chip.active'
        ? { dataset: { vibe: 'deep' } }
        : null;
    const selection = context.window.getGuessMeSelection();
    if (selection.length !== 100 || selection.vibe !== 'deep') throw new Error('custom round length was not read');
    lengthInput.value = '101';
    let rejectedInvalidLength = false;
    try { context.window.getGuessMeSelection(); } catch { rejectedInvalidLength = true; }
    if (!rejectedInvalidLength) throw new Error('round lengths above 100 were accepted');
});

check('community moderation code is removed', () => {
    const activeCode = ['js/app.js', 'js/app-logic.js', 'js/app-state.js', 'database.rules.json']
        .map(file => fs.readFileSync(file, 'utf8'))
        .join('\n');
    if (/cardVotes|cardReports|voteOnCard|reportCard/.test(activeCode)) {
        throw new Error('moderation state or handlers remain active');
    }
});

check('You Get Me rules enforce room roles and question-id bounds', () => {
    const rules = JSON.parse(fs.readFileSync('database.rules.json', 'utf8')).rules.rooms.$roomCode.guessMe;
    if (rules.questionIds['.validate'].includes('numChildren()')
        || !rules.questionIds['.validate'].includes("!newData.child('100').exists()")
        || !rules.questionIds.$questionIndex['.validate'].includes('[1-9][0-9]')
        || !rules.length['.validate'].includes('newData.val() <= 100')) {
        throw new Error('question IDs are not validated with supported list bounds');
    }
    if (rules.hostReady['.write'].includes("members/partner")
        || !rules.partnerReady['.write'].includes('newData.val() === false')) {
        throw new Error('ready state writes are not constrained to the owning player');
    }
});

check('You Get Me lets players choose a round length and requires mutual replay consent', () => {
    const html = fs.readFileSync('index.html', 'utf8');
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const setup = html.match(/id="guessMeQuestionCount"[^>]+/);
    if (!setup || !setup[0].includes('min="1"') || !setup[0].includes('max="100"')
        || !logic.includes("await window.roomRef.child(`guessMe/replayVotes/${myRole}`).set(vote);")
        || !logic.includes("gm.replayVotes?.host !== 'yes' || gm.replayVotes?.partner !== 'yes'")
        || !logic.includes('await startGuessMeReplay(gm);')) {
        throw new Error('custom question count or mutual replay voting is missing');
    }
});

check('You Get Me lobby lets the host approve or deny join requests', () => {
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const lobby = logic.match(/async function renderGuessMe\(gm\) \{([\s\S]*?)if \(gm\.status === 'complete'\)/);
    if (!lobby || !lobby[1].includes('if (isHost)')
        || !lobby[1].includes('createJoinRequestsSection(')
        || !lobby[1].includes('guessMeJoinRequestStatus')) {
        throw new Error('host join-request actions are missing from the You Get Me lobby');
    }
    const listener = logic.match(/if \(role === 'host'\) \{\s*roomJoinRequestsListener = snapshot => \{([\s\S]*?)\n        \};/);
    if (!listener || !listener[1].includes('refreshGuessMeState()')) {
        throw new Error('new join requests do not refresh the visible You Get Me lobby');
    }
    if (!logic.includes('approveButton.onclick = () => resolveJoinRequest(uid, true);')
        || !logic.includes('denyButton.onclick = () => resolveJoinRequest(uid, false);')) {
        throw new Error('host join-request approval or denial action is not wired');
    }
});

check('You Get Me starts automatically only after the approved partner joins', async () => {
    const source = fs.readFileSync('js/app-logic.js', 'utf8');
    const helper = source.slice(source.indexOf('async function maybeStartGuessMeLobby('), source.indexOf('\nasync function transitionGuessMeStatus('));
    const writes = [];
    const values = {
        'members/host': 'host', 'members/partner': 'partner',
        'joinRequests/partner': { status: 'pending' }, 'guessMe/status': 'lobby',
        'guessMe/length': 1, 'guessMe/vibe': 'mixed', gameMode: 'guess-me'
    };
    const card = { id: 'q1', question: 'Question?', options: ['A', 'B', 'C', 'D'], category: 'test' };
    const room = {
        child: path => ({ once: async () => ({ val: () => values[path] }) }),
        update: async value => { writes.push(value); values['guessMe/status'] = value['guessMe/status']; }
    };
    let errors = 0;
    let fail = false;
    const context = vm.createContext({
        window: { currentRoomRole: 'host', roomRef: room },
        currentRoomGameMode: 'guess-me', roomPresence: { partner: { online: false } },
        guessMeInitializing: false, guessMeLobbyStarting: false, guessMeLobbyStartFailed: false,
        guessMeLobbyStartError: '',
        ensureGuessMeQuestionBank: async () => { if (fail) throw new Error('Bank unavailable'); return [card]; },
        pickGuessMeQuestions: () => ['q1'],
        reportGuessMeError: () => { errors++; },
        refreshGuessMeState: () => {}
    });
    vm.runInContext(helper, context);
    const gm = { status: 'lobby', length: 1, vibe: 'mixed' };
    await context.maybeStartGuessMeLobby(gm);
    context.roomPresence.partner.online = true;
    await context.maybeStartGuessMeLobby(gm);
    if (writes.length) throw new Error('game started before the partner was present and approved');
    values['joinRequests/partner'].status = 'approved';
    context.guessMeInitializing = true;
    await context.maybeStartGuessMeLobby(gm);
    context.guessMeInitializing = false;
    fail = true;
    await context.maybeStartGuessMeLobby(gm);
    if (errors !== 1 || !context.guessMeLobbyStartFailed || context.guessMeLobbyStartError !== 'Bank unavailable') {
        throw new Error('failed start was not surfaced for retry');
    }
    fail = false;
    await context.maybeStartGuessMeLobby(gm);
    if (writes.length) throw new Error('failed start retried without user action');
    await Promise.all([context.maybeStartGuessMeLobby(gm, true), context.maybeStartGuessMeLobby(gm, true)]);
    const started = writes[0];
    if (writes.length !== 1 || started['guessMe/status'] !== 'playing'
        || started['guessMe/question'].id !== 'q1' || started['guessMe/questionIds'][0] !== 'q1'
        || started['guessMe/answererUid'] !== 'host' || started['guessMe/predictorUid'] !== 'partner') {
        throw new Error('first question and player roles were not started together exactly once');
    }
    const lobby = source.slice(source.indexOf("    if (gm.status === 'lobby') {", source.indexOf('async function renderGuessMe(gm)')),
        source.indexOf("    if (gm.status === 'ended') {", source.indexOf('async function renderGuessMe(gm)')));
    if (lobby.includes("I'm ready") || lobby.includes('hostReady') || lobby.includes('partnerReady')
        || !lobby.includes('maybeStartGuessMeLobby(gm)') || !lobby.includes('Retry starting game')) {
        throw new Error('lobby still requires readiness or lacks automatic start and retry');
    }
});

check('You Get Me replay starts after mutual approval without a ready check', async () => {
    const source = fs.readFileSync('js/app-logic.js', 'utf8');
    const replay = source.slice(source.indexOf('async function startGuessMeReplay('), source.indexOf('\nasync function maybeStartGuessMeLobby('));
    const writes = [];
    let refreshed = 0;
    const room = {
        update: async values => writes.push(values),
        child: () => ({ remove: async () => {} })
    };
    const context = vm.createContext({
        window: { currentRoomRole: 'host', roomRef: room },
        currentRoomGameMode: 'guess-me', guessMeReplayStarting: false, guessMeInitializing: false,
        guessMeLobbyStartFailed: false, guessMeLobbyStartError: '',
        ensureGuessMeQuestionBank: async () => [{}], pickGuessMeQuestions: () => ['q1'],
        refreshGuessMeState: () => { refreshed++; },
        reportGuessMeError: error => { throw error; }
    });
    vm.runInContext(replay, context);
    const gm = { length: 1, vibe: 'mixed', replayVotes: { host: 'yes', partner: 'no' } };
    await context.startGuessMeReplay(gm);
    if (writes.length) throw new Error('replay started without mutual approval');
    gm.replayVotes.partner = 'yes';
    await context.startGuessMeReplay(gm);
    if (writes.length !== 1 || writes[0]['guessMe/status'] !== 'lobby'
        || writes[0]['guessMe/replayVotes/host'] !== null || writes[0]['guessMe/replayVotes/partner'] !== null
        || refreshed !== 1 || context.guessMeInitializing) {
        throw new Error('approved replay did not prepare and trigger the automatic start');
    }
});

check('You Get Me reveals for both players and supports shared pause, resume, and end', () => {
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const rules = JSON.parse(fs.readFileSync('database.rules.json', 'utf8')).rules.rooms.$roomCode.guessMe.status;
    const ruleTests = fs.readFileSync('tests/database-rules.test.js', 'utf8');
    if (!logic.includes("if (gm.status === 'playing' && ss.answerSubmitted && ss.guessSubmitted && !ss.resolved && isHost)")
        || !logic.includes('if (ss.resolved && !ss.scored && isHost) {\n        (async () => {')
        || !logic.includes('nextBtn.disabled = gm.status === \'paused\' || !ss.scored || !revealReady || !isHost;')
        || !logic.includes("gm.status === 'paused' ? 'Resume game' : 'Pause game'")
        || !logic.includes("textContent = 'End game';")
        || !logic.includes("if (gm.status === 'ended')")) {
        throw new Error('shared reveal, pause/resume, or partial results flow is missing');
    }
    if (!rules['.write'].includes("members/partner")
        || !rules['.validate'].includes("newData.val() === 'paused'")
        || !rules['.validate'].includes("newData.val() === 'ended'")
        || !ruleTests.includes("guessMe/status`), 'paused'"))
        throw new Error('shared game state transitions are not covered by database rules tests');
});

check('You Get Me compares both locked choices before the host can continue', () => {
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    if (!logic.includes("qp.textContent = ss.resolved ? 'Both choices are locked in.")
        || !logic.includes('if (!ss.resolved && q && Array.isArray(q.options)')
        || !logic.includes("comparison.className = 'guess-me-answer-comparison';")
        || !logic.includes("createAnswerTile(answererName, 'chose', revealAnswer")
        || !logic.includes("createAnswerTile(predictorName, 'predicted', revealGuess")
        || !logic.includes('const revealReady = ss.resolved')
        || !logic.includes('|| !revealReady || !isHost;')
        || !logic.includes("if (!isHost || !revealReady || !ss.scored || gm.status !== 'playing') return;")
        || !styles.includes('#guessMeView .guess-me-answer-comparison {')
        || !styles.includes('@media (prefers-reduced-motion: reduce)')) {
        throw new Error('You Get Me should reveal both locked choices together before the host advances');
    }
});

check('After Hours cards sync by id only and need both players to consent', () => {
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const rules = JSON.parse(fs.readFileSync('database.rules.json', 'utf8')).rules.rooms.$roomCode;
    if (!logic.includes('buildSharedCardPayload(currentCard)')
        || !logic.includes("SHARED_CARD_SYNC_KEYS = ['id', 'module'")
        || !logic.includes('isRoomExplicitAllowed()')
        || logic.includes('Explicit cards cannot be started in a paired room')
        || !rules.explicitConsent?.$seat?.['.write']) {
        throw new Error('After Hours room sync is not id-only or not gated on consent');
    }
});

check('existing rooms request independent After Hours permission before starting', async () => {
    const source = fs.readFileSync('js/app-logic.js', 'utf8');
    const helper = source.slice(source.indexOf('async function requestAfterHoursConsent()'), source.indexOf('\nasync function isRoomGameInProgress()'));
    for (const role of ['host', 'partner']) {
        const other = role === 'host' ? 'partner' : 'host';
        const state = {};
        const messages = [];
        let accepted = false;
        let confirmed = false;
        let requests = 0;
        const room = { child: path => ({
            once: async () => ({ val: () => ({ ...state }) }),
            transaction: async update => {
                const request = update(null);
                if (path !== 'switchRequest' || request.label !== 'After Hours consent') throw new Error('incorrect consent request');
                requests++;
                return { committed: true };
            }
        }) };
        const status = {};
        const context = vm.createContext({
            window: { roomRef: room, currentRoomRole: role, firebase: { auth: () => ({ currentUser: { uid: role } }) } },
            document: { getElementById: () => status }, roomPresence: { [other]: { online: true } },
            roomDisplayNames: {}, roomExplicitConsent: {}, localStorage: { setItem() {} },
            EXPLICIT_AGE_CONFIRMATION_KEY: 'age', AFTER_HOURS_CONSENT_REQUEST: 'After Hours consent',
            hasExplicitAgeConfirmation: () => false, confirm: () => { confirmed = true; return true; },
            setExplicitConsent: async value => { state[role] = value; return true; },
            waitForRoomRequest: async () => { if (accepted) state[other] = true; return accepted; },
            showToast: message => messages.push(message), console
        });
        vm.runInContext(helper, context);
        if (await context.requestAfterHoursConsent() || !confirmed || state[role] !== true || state[other] || requests !== 1) {
            throw new Error(`${role} could start without independent partner consent`);
        }
        accepted = true;
        if (!(await context.requestAfterHoursConsent()) || state[other] !== true
            || context.roomExplicitConsent.host !== true || context.roomExplicitConsent.partner !== true) {
            throw new Error(`${role} could not start after both players allowed After Hours`);
        }
        state[other] = false;
        context.roomPresence[other].online = false;
        if (await context.requestAfterHoursConsent() || !status.textContent.includes('online')) {
            throw new Error('offline partner did not block the consent request');
        }
    }
});

check('After Hours request asks the recipient to confirm age and permission', async () => {
    const source = fs.readFileSync('js/app-logic.js', 'utf8');
    const render = source.slice(source.indexOf('function renderSwitchRequestBanner('), source.indexOf('\nfunction isSeatedRoomMember()'));
    const nodes = [];
    const node = () => ({
        children: [], append(...children) { this.children.push(...children); },
        appendChild(child) { this.children.push(child); }, setAttribute() {}, remove() {}
    });
    const request = { by: 'host', label: 'After Hours consent', at: Date.now() };
    const responses = [];
    let consent = 0;
    const room = { child: () => ({
        transaction: async update => { const result = update(request); responses.push(result); return { committed: !!result, snapshot: { val: () => result } }; }
    }) };
    const context = vm.createContext({
        window: { roomRef: room, currentRoomRole: 'partner', firebase: { auth: () => ({ currentUser: { uid: 'partner' } }) } },
        document: { getElementById: () => null, createElement: node, body: { appendChild: child => nodes.push(child) } },
        roomDisplayNames: {}, SWITCH_REQUEST_TIMEOUT_MS: 60000, AFTER_HOURS_CONSENT_REQUEST: 'After Hours consent',
        localStorage: { setItem() {} }, EXPLICIT_AGE_CONFIRMATION_KEY: 'age',
        setExplicitConsent: async () => { consent++; return true; }, showToast() {}, console, Date
    });
    vm.runInContext(render, context);
    context.renderSwitchRequestBanner(request);
    const banner = nodes.at(-1);
    if (!banner.children[0].textContent.includes('18 or older') || consent !== 0) throw new Error('consent was not explicitly requested');
    const [accept, decline] = banner.children[1].children;
    await decline.onclick();
    if (consent !== 0 || responses.at(-1).status !== 'declined') throw new Error('declining granted After Hours consent');
    context.renderSwitchRequestBanner(request);
    await nodes.at(-1).children[1].children[0].onclick();
    if (consent !== 1 || responses.at(-1).status !== 'approved') throw new Error('acceptance did not grant consent before approval');
});

check('room request cleanup completes before starting the next approval', async () => {
    const source = fs.readFileSync('js/app-logic.js', 'utf8');
    const helper = source.slice(source.indexOf('function waitForRoomRequest('), source.indexOf('\nfunction renderSwitchRequestBanner('));
    const node = () => ({ append() {}, appendChild() {}, setAttribute() {}, remove() {} });
    let callback;
    let finishRemove;
    const ref = {
        on: (event, handler) => { callback = handler; }, off() {},
        remove: () => new Promise(resolve => { finishRemove = resolve; })
    };
    const context = vm.createContext({
        document: { createElement: node, body: { appendChild() {} } },
        AFTER_HOURS_CONSENT_REQUEST: 'After Hours consent', SWITCH_REQUEST_TIMEOUT_MS: 60000,
        setTimeout, clearTimeout, console, showToast() {}
    });
    vm.runInContext(helper, context);
    let finished = false;
    const result = context.waitForRoomRequest(ref, 'After Hours consent', 'partner').then(value => {
        finished = true;
        return value;
    });
    callback({ val: () => ({ status: 'approved' }) });
    await Promise.resolve();
    if (finished) throw new Error('next approval could start before the consent request was removed');
    finishRemove();
    if (!(await result)) throw new Error('approved room request did not complete');
});

check('starting a different game mid-game needs the partner to agree', () => {
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const app = fs.readFileSync('js/app.js', 'utf8');
    const rules = JSON.parse(fs.readFileSync('database.rules.json', 'utf8')).rules.rooms.$roomCode;
    const gates = (logic.match(/await confirmRoomSwitch\(/g) || []).length;
    if (gates < 3 || !app.includes("confirmRoomSwitch('You Get Me')") || !rules.switchRequest?.['.write']) {
        throw new Error('pack, deck, Compare First and You Get Me starts are not all gated on partner confirmation');
    }
});

check('approved private rooms direct the host to choose a pack', () => {
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const state = fs.readFileSync('js/app-state.js', 'utf8');
    if (!logic.includes("addChoice('Conversation pack'")
        || !logic.includes('closeDrawer();\n            openRoundBuilder();')
        || !/partnerConnected && currentRoomGameModeLoaded\) \{/.test(logic)
        || !logic.includes('renderPairManagement();\n                maybeStartInitialSimpleGame();\n            }\n        };\n        window.roomRef.child(\'members/partner\')')
        || !state.includes('let currentRoomGameModeLoaded = false;')) {
        throw new Error('regular paired rooms do not offer pack selection after the partner joins');
    }
});

check('room guests follow shared starts and wait for their After Hours permission', async () => {
    const source = fs.readFileSync('js/app-logic.js', 'utf8');
    const helper = source.slice(source.indexOf('function closeIncomingRoomOverlays()'), source.indexOf('\nfunction setActiveNavigationView'));
    const connect = source.slice(source.indexOf('function connectToRoom('), source.indexOf('\nfunction generateRoomCode()'));
    const createDevice = (role = 'partner') => {
        const listeners = {};
        const nodes = {};
        for (const id of ['appDrawer', 'roundBuilderModal', 'guessMeSetupModal', 'simplePlayModal',
            'simpleSetupModal', 'simpleRoomModal', 'simpleJoinModal', 'roundGameChooserModal', 'guessMeView']) {
            const classes = new Set(id === 'guessMeView' ? ['hidden'] : []);
            nodes[id] = { classList: {
                contains: name => classes.has(name),
                add: name => classes.add(name),
                remove: name => classes.delete(name)
            } };
        }
        const room = { child: path => ({
            on: (event, callback) => { listeners[path] = callback; },
            once: async () => ({ exists: () => true }),
            set: async () => {}
        }) };
        const events = [];
        const noop = () => {};
        const context = vm.createContext({
            console, Date, localStorage: { setItem: noop },
            window: {
                db: { ref: () => room }, firebase: { auth: () => ({ currentUser: { uid: role } }) },
                detachOpennessComparison: noop,
                attachOpennessComparison: () => { context.closeIncomingRoomOverlays(); events.push('comparison'); }
            },
            document: {
                getElementById: id => nodes[id] || null,
                querySelector: () => null
            },
            partnerConnected: false, currentRoomGameMode: null, currentRoomGameModeLoaded: false,
            simpleRoomLoadError: null, roomDisplayNames: {}, playerNames: {}, roomExplicitConsent: {},
            currentCard: null, browseMode: false, masterDatabase: [], lastSyncedAt: null,
            sharedDeckRound: null, unspentDeck: [], roundStats: {}, passedCardIds: [],
            detachRoomAccessListeners: noop, startRoomPresence: noop, renderPresenceIndicator: noop,
            renderCard: card => events.push(`card:${card.id}`), adoptSharedRoundDeck: noop,
            setCardActionStatus: noop, updateSyncStatus: noop, attachPrivateRevealListener: noop,
            attachPartnerCardListener: noop, renderSwitchRequestBanner: noop, renderPairManagement: noop,
            maybeStartInitialSimpleGame: noop,
            attachGuessMeRequestListener: noop, updatePrivateShareUi: noop, renderWildRevealEntries: noop,
            updateConnectionStatus: noop, loadPlayedCardsFromRoom: noop, detachGuessMeListener: noop,
            attachGuessMeListener: noop, resetLocalConversation: noop, renderSimpleRoom: noop,
            setPairStatus: noop, showToast: message => events.push(`toast:${message}`),
            hasExplicitAgeConfirmation: () => true,
            loadExplicitCards: async () => {
                context.masterDatabase.push({ id: 'adult', module: 'explicit', prompt: 'Private prompt' });
                return true;
            },
            closeDrawer: () => nodes.appDrawer.classList.add('hidden'),
            closeRoundBuilder: () => nodes.roundBuilderModal.classList.add('hidden'),
            closeGuessMeSetup: () => nodes.guessMeSetupModal.classList.add('hidden'),
            setModalOpen: (node, open) => node.classList[open ? 'remove' : 'add']('hidden'),
            hideGuessMeView: () => nodes.guessMeView.classList.add('hidden'),
            showGuessMeView: () => { nodes.guessMeView.classList.remove('hidden'); events.push('guess'); },
            showHomeView: () => events.push('home'),
            drawNextCard: (remote, sync) => events.push(`complete:${remote}:${sync}`),
            showGameView: () => { nodes.guessMeView.classList.add('hidden'); events.push('conversation'); }
        });
        vm.runInContext(helper + '\n' + connect, context);
        context.connectToRoom('room', role);
        return {
            context, nodes, events,
            emit: (path, value) => listeners[path]({ val: () => value }),
            overlaysClosed: () => ['appDrawer', 'roundBuilderModal', 'guessMeSetupModal', 'simplePlayModal',
                'simpleSetupModal', 'simpleRoomModal', 'simpleJoinModal', 'roundGameChooserModal'].every(id => nodes[id].classList.contains('hidden'))
        };
    };
    const card = { id: 'first', module: 'spark', prompt: 'Question', sharedRoundStartedAt: 123, startedBy: 'host' };
    for (const order of ['card-first', 'mode-first', 'switch-from-comparison']) {
        const device = createDevice();
        if (order === 'switch-from-comparison') {
            device.emit('gameMode', 'compare-first');
            for (const node of Object.values(device.nodes)) node.classList.remove('hidden');
            device.emit('activeCard', card);
            device.emit('gameMode', 'conversation');
        } else if (order === 'card-first') {
            device.emit('activeCard', card);
            device.emit('gameMode', 'conversation');
        } else {
            device.emit('gameMode', 'conversation');
            device.emit('activeCard', card);
        }
        if (!device.events.includes('conversation') || !device.overlaysClosed()) {
            throw new Error(`Guest did not see the conversation for ${order}`);
        }
    }
    const guess = createDevice();
    guess.emit('gameMode', 'guess-me');
    if (!guess.events.includes('guess') || !guess.overlaysClosed()) throw new Error('You Get Me did not open for the guest');
    const finished = createDevice();
    finished.emit('gameMode', 'conversation');
    finished.emit('activeCard', { conversationComplete: true, deckRoundId: 'deck', startedBy: 'host', played: 5, passed: 1, passedCardIds: ['last'] });
    if (!finished.events.includes('complete:true:false') || !finished.overlaysClosed()
        || finished.context.roundStats.played !== 5 || finished.context.roundStats.passed !== 1
        || finished.context.passedCardIds.join(',') !== 'last') {
        throw new Error('Guest did not see the shared conversation completion');
    }

    const adult = createDevice();
    adult.emit('gameMode', 'conversation');
    adult.emit('activeCard', { id: 'adult', module: 'explicit', sharedRoundStartedAt: 124, startedBy: 'host' });
    adult.emit('explicitConsent', { host: true, partner: false });
    if (adult.events.includes('conversation') || adult.events.includes('card:adult')) {
        throw new Error('After Hours was shown before the guest allowed it');
    }
    adult.emit('explicitConsent', { host: true, partner: true });
    await new Promise(resolve => setImmediate(resolve));
    if (!adult.events.includes('conversation') || !adult.events.includes('card:adult') || !adult.overlaysClosed()) {
        throw new Error('After Hours did not open after the guest permission synced');
    }
    const unconfirmed = createDevice();
    unconfirmed.context.hasExplicitAgeConfirmation = () => false;
    unconfirmed.emit('gameMode', 'conversation');
    unconfirmed.emit('explicitConsent', { host: true, partner: true });
    unconfirmed.emit('activeCard', { id: 'adult', module: 'explicit', sharedRoundStartedAt: 125, startedBy: 'host' });
    if (unconfirmed.events.includes('conversation') || unconfirmed.events.includes('card:adult')) {
        throw new Error('After Hours bypassed age confirmation');
    }
    const stale = createDevice();
    let finishLoading;
    stale.context.loadExplicitCards = () => new Promise(resolve => { finishLoading = resolve; });
    stale.emit('gameMode', 'conversation');
    stale.emit('explicitConsent', { host: true, partner: true });
    stale.emit('activeCard', { id: 'adult', module: 'explicit', sharedRoundStartedAt: 126, startedBy: 'host' });
    stale.emit('activeCard', card);
    finishLoading(true);
    await new Promise(resolve => setImmediate(resolve));
    if (stale.events.includes('card:adult') || stale.context.currentCard.id !== 'first') {
        throw new Error('A delayed After Hours load replaced a newer card');
    }
    const host = createDevice('host');
    host.emit('gameMode', 'guess-me');
    if (host.nodes.simpleRoomModal.classList.contains('hidden')) throw new Error('Guest overlay handling changed the host setup');
});

check('You Get Me starts and replays bring the guest back without interrupting on other updates', () => {
    const source = fs.readFileSync('js/app-logic.js', 'utf8');
    const functions = source.slice(source.indexOf('function attachGuessMeListener()'), source.indexOf('\nfunction leaveGuessMeRoom()'));
    const listeners = {};
    let openings = 0;
    const noop = () => {};
    const context = vm.createContext({
        window: { currentRoomRole: 'partner', roomRef: { child: path => ({
            on: (event, listener) => { listeners[path] = listener; },
            off: noop
        }) } },
        currentRoomGameMode: 'guess-me', guessMeListener: null, guessMeListenerRefs: [],
        refreshGuessMeState: noop, reportGuessMeError: noop,
        closeIncomingRoomOverlays: noop, showGuessMeView: () => { openings++; }
    });
    vm.runInContext(functions, context);
    context.attachGuessMeListener();
    const status = value => listeners['guessMe/status']({ key: 'status', val: () => value });
    status('lobby');
    status('lobby');
    listeners['guessMe/question']({ key: 'question', val: () => ({}) });
    if (openings !== 1) throw new Error('Non-start updates interrupted the guest');
    status('playing');
    status('complete');
    status('lobby');
    if (openings !== 3) throw new Error('The guest did not return for a game start or replay');
    context.currentRoomGameMode = 'conversation';
    status('playing');
    if (openings !== 3) throw new Error('An inactive You Get Me game interrupted another mode');
});

check('round-end chooser opens each game setup without leaving the room', () => {
    const source = fs.readFileSync('js/app-logic.js', 'utf8');
    const helper = source.slice(source.indexOf('function openRoundGameChooser()'), source.indexOf('\nlet pendingSimplePlay'));
    const events = [];
    const modal = {};
    const context = vm.createContext({
        window: { roomRef: {}, openCompareFirstSetup: experience => events.push(experience ? 'experience' : 'curious') },
        document: { getElementById: () => modal, querySelector: () => ({ focus() {} }) },
        setModalOpen: (node, open) => events.push(open ? 'open' : 'close'),
        simplePlayNames: { conversation: '', 'guess-me': '', curious: '', experience: '' },
        openRoundBuilder: () => events.push('conversation'),
        openGuessMeSetup: () => events.push('guess-me'),
        showToast: message => events.push(message)
    });
    vm.runInContext(helper, context);
    context.openRoundGameChooser();
    for (const game of ['conversation', 'guess-me', 'curious', 'experience']) context.chooseRoundGame(game);
    if (events.join(',') !== 'open,close,conversation,close,guess-me,close,curious,close,experience' || !context.window.roomRef) {
        throw new Error('chooser did not route to the selected setup in the existing room');
    }
});

check('ended You Get Me offers both players a game choice without leaving the room', async () => {
    const source = fs.readFileSync('js/app-logic.js', 'utf8');
    const render = source.slice(source.indexOf('async function renderGuessMe(gm)'), source.indexOf('\nwindow.renderGuessMe = renderGuessMe;'));
    for (const role of ['host', 'partner']) {
        const node = () => ({
            children: [], append(...children) { this.children.push(...children); },
            appendChild(child) { this.children.push(child); },
            replaceChildren() { this.children = []; }, setAttribute() {}
        });
        const view = node();
        let opened = 0;
        let left = 0;
        const room = {};
        const context = vm.createContext({
            window: { currentRoomRole: role, roomRef: room },
            document: { getElementById: () => view, createElement: node },
            roomDisplayNames: { host: { name: 'A' }, partner: { name: 'B' } },
            openRoundGameChooser: () => { opened++; },
            leaveGuessMeRoom: () => { left++; }
        });
        vm.runInContext(render, context);
        await context.renderGuessMe({
            status: 'ended', length: 5, currentIndex: 2,
            submissionStatus: { resolved: true }, scores: { host: 1, partner: 2 }
        });
        const card = view.children[1];
        const summary = card.children[0].children.find(child => child.textContent?.startsWith('Completed'));
        const choose = card.children.find(child => child.textContent === 'Choose a game');
        const leave = card.children.find(child => child.textContent === 'Leave game');
        if (!choose || !leave || summary?.textContent !== 'Completed 3 of 5 questions. A: 1 correct · B: 2 correct (3 total).') {
            throw new Error(`${role} did not see partial results and both available actions`);
        }
        choose.onclick();
        if (opened !== 1 || left !== 0 || context.window.roomRef !== room) {
            throw new Error(`${role} could not choose another game while staying in the room`);
        }
    }
});

check('You Get Me game chooser withdraws a pending replay vote', async () => {
    const source = fs.readFileSync('js/app-logic.js', 'utf8');
    const start = source.indexOf('        const replayVotes = gm.replayVotes || {};');
    const end = source.indexOf('        view.appendChild(card);', start);
    const fragment = source.slice(start, end);
    const writes = [];
    let opened = 0;
    const createNode = () => ({
        children: [], append(...children) { this.children.push(...children); },
        appendChild(child) { this.children.push(child); }, setAttribute() {}
    });
    const card = createNode();
    const context = vm.createContext({
        gm: { replayVotes: { partner: 'yes' } }, isHost: false, card,
        document: { createElement: createNode },
        window: { roomRef: { child: path => ({ set: async value => writes.push([path, value]) }) } },
        leaveGuessMeRoom() {}, reportGuessMeError: error => { throw error; },
        openRoundGameChooser: () => { opened++; }
    });
    vm.runInContext(fragment, context);
    const chooser = card.children.find(node => node.textContent === 'Choose a different game');
    if (!chooser) throw new Error('game chooser is missing');
    await chooser.onclick();
    if (opened !== 1 || writes.length !== 1 || writes[0][0] !== 'guessMe/replayVotes/partner' || writes[0][1] !== 'no') {
        throw new Error('pending replay vote was not withdrawn before selecting another game');
    }
});

check('shared conversation starts only after the host syncs its first card', () => {
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const rules = JSON.parse(fs.readFileSync('database.rules.json', 'utf8')).rules.rooms.$roomCode.activeCard;
    const start = logic.match(/async function applyRoundSelection\(selection[\s\S]*?\n}\n\nfunction openRoundBuilder/);
    const listener = logic.match(/activeCardSyncListener = snapshot => \{([\s\S]*?)\n    \};/);
    const createRoom = logic.match(/async function createRoom\([^)]*\) \{([\s\S]*?)\n}\n\nasync function requestRoomAccess/);
    if (!start || !start[0].includes('await window.roomRef.child(\'activeCard\').set({')
        || !start[0].includes('sharedRoundStartedAt: Date.now()')
        || !start[0].includes('Could not start the shared conversation because room sync failed')
        || !listener || !listener[1].includes('Number.isFinite(remoteCard?.sharedRoundStartedAt)')
        || !listener[1].includes('sharedRoundStartedBeforeModeLoaded = true')
        || !createRoom || createRoom[1].includes('activeCard')
        || !start[0].includes('isSeatedRoomMember()')) {
        throw new Error('paired players do not share an acknowledged round-start transition');
    }
    if (!/if \(sharedRoundStartedBeforeModeLoaded\) \{\s+sharedRoundStartedBeforeModeLoaded = false;\s+closeIncomingRoomOverlays\(\);\s+showGameView\(\);/.test(logic)) {
        throw new Error('the round-start transition is not applied after the room mode loads');
    }
    if (!rules['.write'].includes("members/host")
        || !rules['.write'].includes("members/partner")
        || !rules.startedBy) {
        throw new Error('either room member should be able to publish the shared active card, stamped with their uid');
    }
});

check('Shared Deck rules allow members to read the collection and owners to manage their cards', () => {
    const sharedDeck = JSON.parse(fs.readFileSync('database.rules.json', 'utf8'))
        .rules.rooms.$roomCode.sharedDeck;
    const memberCheck = "auth.uid === root.child('rooms').child($roomCode).child('members/host').val()";
    if (!sharedDeck['.read'] || !sharedDeck['.read'].includes(memberCheck)
        || !sharedDeck['.read'].includes("members/partner")) {
        throw new Error('member read access is not granted at sharedDeck collection path');
    }
    if (!sharedDeck.$cardId['.write'].includes("auth.uid === newData.child('addedBy').val()")
        || !sharedDeck.$cardId['.write'].includes("auth.uid === data.child('addedBy').val()")) {
        throw new Error('shared card writes/deletes are not restricted to their owner');
    }
});

check('partner card receiver accepts supported Level 4 cards', async () => {
    const values = new Map();
    const storage = {
        getItem: key => values.get(key) || null,
        setItem: (key, value) => values.set(key, value),
        removeItem: key => values.delete(key)
    };
    const context = vm.createContext({
        window: {
            firebase: { auth: () => ({ currentUser: { uid: 'partner-uid' } }) },
            firebaseAuthReady: Promise.resolve({ uid: 'partner-uid' })
        },
        localStorage: storage,
        sessionStorage: storage,
        document: {},
        console: { error() {}, warn() {}, log() {} }
    });
    vm.runInContext(fs.readFileSync('js/app-state.js', 'utf8'), context);
    vm.runInContext(fs.readFileSync('js/app-logic.js', 'utf8'), context);
    context.renderPartnerCards = () => {};
    let removed = false;
    const snapshot = {
        key: 'shared-level-four',
        val: () => ({
            senderUid: 'host-uid',
            createdAt: new Date().toISOString(),
            card: {
                module: 'life', category: 'Deep Connection', intensity: 4,
                prompt: 'What is something meaningful you want us to explore?',
                promptStyle: 'question', contextType: 'story'
            }
        })
    };
    await context.receivePartnerCard(snapshot, {
        child: () => ({ remove: async () => { removed = true; } })
    });
    const savedCards = vm.runInContext('partnerCards', context);
    if (savedCards.length !== 1 || savedCards[0].intensity !== 4) {
        throw new Error('Level 4 partner card was not saved');
    }
    if (!removed) throw new Error('received partner card was not removed from the room');
});

check('card flag menu and flagged list are wired up', () => {
    const app = fs.readFileSync('js/app.js', 'utf8');
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const state = fs.readFileSync('js/app-state.js', 'utf8');
    if (!state.includes("'closer_flags'") || !app.includes('flagCheck') || !logic.includes('Copy flagged list')) {
        throw new Error('flag-this-card feature is not fully wired');
    }
});

check('malformed saved arrays are backed up and reported without replacing the original', () => {
    const values = new Map([['closer_custom_cards', '{broken-json']]);
    const storage = {
        getItem: key => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value),
        removeItem: key => values.delete(key)
    };
    const context = vm.createContext({
        window: { localStorage: storage, sessionStorage: storage },
        localStorage: storage,
        sessionStorage: storage,
        console: { error() {}, warn() {}, log() {} }
    });
    vm.runInContext(fs.readFileSync('js/app-state.js', 'utf8'), context);
    if (values.get('closer_custom_cards') !== '{broken-json') {
        throw new Error('malformed source data was overwritten');
    }
    if (values.get('closer_recovery_backup_closer_custom_cards') !== '{broken-json') {
        throw new Error('malformed source data was not copied for recovery');
    }
    if (vm.runInContext('customUserCards.length', context) !== 0
        || !context.getStorageRecoveryNotice().includes('Recovery copies were kept')) {
        throw new Error('safe fallback or recovery notice was not provided');
    }
});

check('blocked browser storage does not abort application state initialization', () => {
    const unavailableStorage = {
        getItem() { throw new Error('Storage access denied'); },
        setItem() { throw new Error('Storage access denied'); },
        removeItem() { throw new Error('Storage access denied'); }
    };
    const context = vm.createContext({
        window: { localStorage: unavailableStorage, sessionStorage: unavailableStorage },
        localStorage: unavailableStorage,
        sessionStorage: unavailableStorage,
        console: { error() {}, warn() {}, log() {} }
    });
    vm.runInContext(fs.readFileSync('js/app-state.js', 'utf8'), context);
    if (vm.runInContext('customUserCards.length', context) !== 0
        || !context.getStorageRecoveryNotice().includes('could not be read safely')) {
        throw new Error('storage unavailability was not handled safely');
    }
});

check('modal scroll lock contains page scrolling and restores the previous position', () => {
    const body = { style: { position: 'relative', top: '', left: '', right: '', width: '', overflow: 'auto' } };
    const root = { style: { overflow: 'auto' } };
    const makeModal = () => {
        const modal = { hidden: true };
        modal.classList = {
            remove() { modal.hidden = false; },
            add() { modal.hidden = true; }
        };
        return modal;
    };
    const firstModal = makeModal();
    const secondModal = makeModal();
    let restoredScrollY = null;
    const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    const context = vm.createContext({
        window: {
            localStorage: storage,
            sessionStorage: storage,
            scrollY: 240,
            pageYOffset: 240,
            scrollTo: (_x, y) => { restoredScrollY = y; }
        },
        localStorage: storage,
        sessionStorage: storage,
        document: {
            body,
            documentElement: root,
            querySelector: () => [firstModal, secondModal].find(modal => !modal.hidden) || null
        },
        console: { error() {}, warn() {}, log() {} }
    });
    vm.runInContext(fs.readFileSync('js/app-state.js', 'utf8'), context);
    context.setModalOpen(firstModal, true);
    if (body.style.position !== 'fixed' || body.style.top !== '-240px'
        || body.style.overflow !== 'hidden' || root.style.overflow !== 'hidden') {
        throw new Error('opening a modal did not lock the page at its current position');
    }
    context.setModalOpen(secondModal, true);
    context.setModalOpen(firstModal, false);
    if (body.style.position !== 'fixed') throw new Error('closing one modal unlocked the page under another modal');
    context.setModalOpen(secondModal, false);
    if (body.style.position !== 'relative' || body.style.overflow !== 'auto'
        || root.style.overflow !== 'auto' || restoredScrollY !== 240) {
        throw new Error('closing the last modal did not restore the page styles and scroll position');
    }
});

check('community cards load in bounded background pages after the app is ready', async () => {
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const initializer = logic.slice(logic.indexOf('async function initDatabase()'), logic.indexOf('async function loadCommunityCards()'));
    if (initializer.includes("ref('cards')") || !logic.includes('limitToFirst(COMMUNITY_CARD_PAGE_SIZE + 1 +')) {
        throw new Error('community cards still load on startup or without a page bound');
    }
    if (!initializer.includes('scheduleCommunityDeckLoad();')
        || !logic.includes('window.requestAnimationFrame(() => window.requestAnimationFrame(startLoading))')
        || !logic.includes('async function loadCommunityDeck()')) {
        throw new Error('the Global Deck is not scheduled to load after the initial screen');
    }
    if (!html.includes('id="communityCardsStatus"')
        || !html.includes('class="btn-secondary hidden" id="loadCommunityCardsBtn"')
        || !html.includes('Global Deck cards load automatically in the background')) {
        throw new Error('Global Deck automatic status or failure-only retry control is missing');
    }
    const records = Array.from({ length: 250 }, (_, index) => {
        const key = `card-${String(index).padStart(3, '0')}`;
        return [key, { id: key, prompt: `Prompt ${index}`, visibility: 'community' }];
    });
    const requests = [];
    const db = {
        ref: () => {
            const request = { cursor: null, limit: null };
            const query = {
                orderByKey: () => query,
                startAt: cursor => { request.cursor = cursor; return query; },
                limitToFirst: limit => { request.limit = limit; return query; },
                once: async () => {
                    requests.push(request);
                    const start = request.cursor ? records.findIndex(([key]) => key === request.cursor) : 0;
                    const rows = records.slice(start, start + request.limit);
                    return { forEach: callback => rows.forEach(([key, value]) => callback({ key, val: () => value })) };
                }
            };
            return query;
        }
    };
    const elements = { communityCardsStatus: { textContent: '' } };
    const context = vm.createContext({
        window: { db },
        document: { getElementById: id => elements[id] || null },
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        console,
        setTimeout,
        clearTimeout
    });
    vm.runInContext(fs.readFileSync('js/app-state.js', 'utf8'), context);
    vm.runInContext(fs.readFileSync('js/app-logic.js', 'utf8'), context);
    context.updateCuratedPackMeta = () => {};
    context.updateRoundMatchCount = () => {};

    await context.loadCommunityCards();
    if (requests.length !== 1 || requests[0].limit !== 101 || context.window.masterDatabase.length !== 100) {
        throw new Error(`first page mismatch: requests=${requests.length}, limit=${requests[0]?.limit}, cards=${context.window.masterDatabase?.length}, status=${elements.communityCardsStatus.textContent}`);
    }
    await context.loadCommunityCards();
    if (requests.length !== 2 || requests[1].cursor !== 'card-099' || requests[1].limit !== 102
        || context.window.masterDatabase.length !== 200
        || elements.communityCardsStatus.textContent.includes('Load more')) {
        throw new Error('continuation page did not resume after the last loaded key');
    }
    await context.loadCommunityCards();
    if (requests.length !== 3 || requests[2].cursor !== 'card-199'
        || context.window.masterDatabase.length !== 250) {
        throw new Error('final page did not finish incremental loading');
    }

    const backgroundRequests = [];
    const backgroundElements = { communityCardsStatus: { textContent: '' } };
    const backgroundContext = vm.createContext({
        window: {
            db: {
                ref: () => {
                    const request = { cursor: null, limit: null };
                    const query = {
                        orderByKey: () => query,
                        startAt: cursor => { request.cursor = cursor; return query; },
                        limitToFirst: limit => { request.limit = limit; return query; },
                        once: async () => {
                            backgroundRequests.push(request);
                            const start = request.cursor ? records.findIndex(([key]) => key === request.cursor) : 0;
                            const rows = records.slice(start, start + request.limit);
                            return { forEach: callback => rows.forEach(([key, value]) => callback({ key, val: () => value })) };
                        }
                    };
                    return query;
                }
            }
        },
        document: { getElementById: id => backgroundElements[id] || null },
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        console,
        setTimeout: callback => { callback(); return 0; },
        clearTimeout
    });
    vm.runInContext(fs.readFileSync('js/app-state.js', 'utf8'), backgroundContext);
    vm.runInContext(fs.readFileSync('js/app-logic.js', 'utf8'), backgroundContext);
    backgroundContext.updateCuratedPackMeta = () => {};
    backgroundContext.updateRoundMatchCount = () => {};
    await backgroundContext.loadCommunityDeck();
    if (backgroundRequests.length !== 3 || backgroundRequests[2].cursor !== 'card-199'
        || backgroundContext.window.masterDatabase.length !== 250
        || !backgroundElements.communityCardsStatus.textContent.includes('Global Deck is up to date.')) {
        throw new Error('background load did not fetch the complete deck in bounded pages');
    }
});

check('preview mode displays progress and keeps its label inside the card header', () => {
    const app = fs.readFileSync('js/app.js', 'utf8');
    const logic = fs.readFileSync('js/app-logic.js', 'utf8');
    const styles = fs.readFileSync('css/styles.css', 'utf8');
    const progress = logic.match(/function updateCardProgressSlider\(\) \{([\s\S]*?)\n\}/);
    const draw = logic.match(/function drawNextCard\([\s\S]*?\n\}/);
    const renderCard = logic.match(/function renderCard\(card\) \{([\s\S]*?)\n\}/);
    const renderAnswers = logic.match(/function renderCardAnswerPanel\(card\) \{([\s\S]*?)\n\}/);
    const browseStyle = styles.match(/\.browse-indicator \{([^}]*)\}/);
    if (!progress || progress[1].includes('if (browseMode)')
        || !progress[1].includes('text.textContent = `${played} / ${total}`;')) {
        throw new Error('preview mode does not update the selected-round progress indicator');
    }
    if (!html.includes('Preview · not saved')
        || !browseStyle?.[1].includes('white-space: normal;')
        || !browseStyle[1].includes('max-width: calc(100% - 44px);')) {
        throw new Error('preview label can overflow the card header');
    }
    const customTabStart = html.indexOf('id="customTab"');
    const previewByCardPosition = html.indexOf('id="previewCustomCardsBtn"');
    const previewByListPosition = html.indexOf('id="previewCustomListBtn"');
    const cardBrowser = logic.match(/function renderCardBrowserDrawerContent\(content, initialView = 'list'\) \{([\s\S]*?)\n\}/);
    if (customTabStart < 0
        || previewByCardPosition < customTabStart
        || previewByListPosition < customTabStart
        || !html.includes('Preview individual questions and add the ones you want to a custom deck.')
        || html.includes('id="browseModeCustomBtn"')
        || html.includes('id="previewRoundListBtn"')
        || !app.includes("openCustomDeckCardBrowser('card')")
        || !app.includes("openCustomDeckCardBrowser('list')")
        || !app.includes("renderCardBrowserDrawerContent(document.getElementById('drawerContent'), view)")
        || !cardBrowser?.[1].includes("intro.textContent = 'Preview each question, then add or remove cards from your custom deck.';")
        || !cardBrowser?.[1].includes("addBtn.textContent = already ? 'Remove from deck' : 'Add to deck';")
        || !cardBrowser[1].includes("if (cardIndex >= 0) deck.cardIds.splice(cardIndex, 1);")
        || !cardBrowser[1].includes("showToast(cardIndex >= 0 ? 'Removed from deck.' : 'Added to deck.');")
        || !cardBrowser[1].includes("createDeckBtn.textContent = 'New deck';")
        || !cardBrowser[1].includes("listViewButton.textContent = 'List view';")
        || !cardBrowser[1].includes("cardViewButton.textContent = 'Card view';")
        || !cardBrowser[1].includes("'card-container card-browser-item card-preview-item'")
        || !cardBrowser[1].includes("'drawer-item card-browser-item'")
        || !cardBrowser[1].includes("previewFace.className = 'card-face card-browser-preview-face'")
        || !cardBrowser[1].includes("`${cardIndex + 1} of ${matchingCards.length}`")
        || !cardBrowser[1].includes("const cardsToRender = currentView === 'card' ? [currentCards[cardIndex]] : currentCards;")
        || !cardBrowser[1].includes("previousCardButton.textContent = 'Previous card';")
        || !cardBrowser[1].includes("nextCardButton.textContent = 'Next card';")
        || !cardBrowser[1].includes('card.options.join')
        || !cardBrowser[1].includes('displayedLimit += 60;')
        || !styles.includes('.card-browser-list.card-view {')
        || !renderAnswers?.[1].includes('if (browseMode)')
        || !renderAnswers[1].includes('radio.disabled = true;')
        || !renderAnswers[1].includes("submitButton.classList.add('hidden')")
        || !draw?.[0].includes("if (!browseMode) {\n        try {\n            localStorage.setItem('closer_unspent_deck'")
        || !renderCard?.[1].includes("browseIndicator.classList.toggle('hidden', !browseMode)")
        || !logic.match(/function updateTurnIndicator\(\) \{[\s\S]*?turnIndicator\.classList\.add\('hidden'\)/)) {
        throw new Error('preview list/card views or preview-only persistence behavior are missing');
    }
});

check('validate cards.json', () => { execSync('node validate-cards.js cards.json', { stdio: 'pipe' }); });
check('validate explicit-cards.json', () => { execSync('node validate-cards.js explicit-cards.json', { stdio: 'pipe' }); });
check('rephrased explicit prompt templates stay varied and retain their cards', () => {
    const bank = JSON.parse(fs.readFileSync('explicit-cards.json', 'utf8'));
    const cardsById = new Map(bank.cards.map(card => [card.id, card]));
    const expectedIds = [
        '0001 0051 0076 0101 0126 0151 0176 0201 0251 0276 0301 0326 0351 0376 0401 0426 0451 0476',
        '0003 0053 0078 0103 0128 0153 0178 0203 0253 0278 0303 0328 0353 0378 0403 0428 0453 0478',
        '0005 0030 0055 0080 0105 0130 0155 0180 0205 0230 0255 0280 0305 0330 0355 0380 0405 0430 0455 0480',
        '0009 0059 0084 0109 0134 0159 0184 0209 0234 0259 0284 0309 0334 0359 0384 0409 0434 0459 0484',
        '0024 0074 0099 0124 0149 0174 0199 0224 0249 0274 0299 0324 0349 0374 0399 0424 0449 0474 0499',
        '0015 0040 0065 0090 0115 0140 0165 0190 0215 0240 0265 0290 0315 0340 0365 0390 0415 0440 0465 0490'
    ].flatMap(group => group.split(' ').map(id => `explicit-${id}`));
    const repeatedTemplates = /would you be into it\s*[—–-]\s*or save that for later|slow and teasing or straight to the good stuff|who.?s calling the shots during|director.?s cut|if you get quiet while|position or setup you’ve been wanting to try for/i;
    if (expectedIds.length !== 114
        || expectedIds.some(id => !cardsById.has(id))
        || expectedIds.some(id => repeatedTemplates.test(cardsById.get(id).prompt))
        || bank.cards.some(card => repeatedTemplates.test(card.prompt))) {
        throw new Error('targeted explicit prompts should retain their IDs without restoring repeated templates');
    }
});
check('oral-sex prompts use invitational, non-pressuring language', () => {
    const bank = JSON.parse(fs.readFileSync('explicit-cards.json', 'utf8'));
    const recentOralPrompts = bank.cards.filter(card => card.category === 'Oral Sex' && card.id.startsWith('new-'));
    const aggressivePhrasing = /ten times harder|push harder|grip tightly|working perfectly|working flawlessly|TRUTH:|intense oral sex/i;
    if (recentOralPrompts.length !== 10 || recentOralPrompts.some(card => aggressivePhrasing.test(card.prompt))) {
        throw new Error('recent oral-sex prompts still contain forceful or performance-focused wording');
    }
});
check('explicit prompts avoid pressure in sleep, oral-sex, and edging scenarios', () => {
    const bank = JSON.parse(fs.readFileSync('explicit-cards.json', 'utf8'));
    const cardsById = new Map(bank.cards.map(card => [card.id, card]));
    const expected = new Map([
        ['new-39340cc5-c476-4b70-9d35-ab957048ceba', {
            promptIncludes: ['nonsexual', 'wait until we’re both awake'],
            options: []
        }],
        ['new-4b9d58f4-d352-42fe-a52f-d8760d29533b', {
            promptIncludes: ['check in or pause'],
            options: []
        }],
        ['new-12f94420-b80d-4c2e-bf64-9bdab1799602', {
            promptIncludes: [],
            options: [
                'Resting my hands at your hips, if that feels good',
                'Keeping my hands completely away so you focus on the mouth',
                'Checking with you before holding your hands',
                'Letting you guide my hands or hair, if you want'
            ]
        }],
        ['new-ff0a4ad2-366b-401e-969b-b73121d57864', {
            promptIncludes: [],
            options: [
                'Making eye contact when it feels natural',
                'Closing my eyes fully to sink deeply into the physical sensations',
                'Gently running your hands through my hair, if we both enjoy it',
                'Sharing sounds or words that feel natural'
            ]
        }]
    ]);

    for (const [id, check] of expected) {
        const card = cardsById.get(id);
        const text = card ? [card.prompt, ...(card.options || [])].join(' ') : '';
        if (!card || check.promptIncludes.some(phrase => !card.prompt.includes(phrase))
            || (check.options.length && JSON.stringify(card.options) !== JSON.stringify(check.options))
            || /masturbating aggressively|while you were trying to sleep|aggressively to anchor|restraining your hands|aggressively guide|absolute limit of time|before you lose control/i.test(text)) {
            throw new Error(`explicit card ${id} is missing the safer wording`);
        }
    }
});

Promise.all(pendingChecks).then(() => {
    if (failures > 0) { console.error(`\n${failures} smoke test(s) failed.`); process.exit(1); }
    else { console.log('\nAll smoke tests passed.'); }
});