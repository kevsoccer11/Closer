(() => {
    const labels = { O: 'Yes', M: 'Maybe', N: 'Not for me' };
    const experienceLabels = { H: 'I have', N: 'I haven’t', P: 'Prefer not to say' };
    const questionCounts = { relationship: 80, sexual: 140, 'sexual-v2': 140, experience: 100 };
    let room = null;
    let currentListener = null;
    let retryTimer = null;
    let generation = 0;
    let bank = null;

    function showView() {
        document.body.classList.remove('landing');
        ['homeView', 'exploreView', 'guessMeView'].forEach(id => document.getElementById(id)?.classList.add('hidden'));
        document.querySelector('main')?.classList.add('hidden');
        document.querySelector('.response-section')?.classList.add('hidden');
        document.getElementById('compareFirstView').classList.remove('hidden');
    }

    function showIncomingSession() {
        if (document.getElementById('appDrawer')?.classList.contains('hidden') === false) closeDrawer();
        if (document.getElementById('roundBuilderModal')?.classList.contains('hidden') === false) closeRoundBuilder();
        if (document.getElementById('guessMeSetupModal')?.classList.contains('hidden') === false) closeGuessMeSetup();
        showView();
    }

    function element(tag, text, className) {
        const node = document.createElement(tag);
        if (text) node.textContent = text;
        if (className) node.className = className;
        return node;
    }

    function button(text, handler, className = 'btn-secondary') {
        const node = element('button', text, className);
        node.type = 'button';
        node.onclick = handler;
        return node;
    }

    function report(error) {
        console.error('Comparison game failed:', error);
        const view = document.getElementById('compareFirstView');
        const status = view.querySelector('[role="alert"]') || element('p');
        status.setAttribute('role', 'alert');
        status.textContent = `The comparison game could not sync: ${error.message}`;
        if (!status.parentNode) view.append(status);
    }

    async function loadBank() {
        if (bank) return bank;
        const response = await fetch('compare-first-questions.json?v=496', { cache: 'no-store' });
        if (!response.ok) throw new Error(`Question bank returned ${response.status}`);
        const data = await response.json();
        for (const type of Object.keys(questionCounts)) {
            if (!Array.isArray(data[type]) || data[type].length !== questionCounts[type]
                || data[type].some(question => typeof question.id !== 'string' || typeof question.prompt !== 'string')) {
                throw new Error(`Invalid ${type} question set`);
            }
        }
        bank = data;
        return bank;
    }

    function draftKey(sessionId, uid) {
        return `closer_compare_first_${sessionId}_${uid}`;
    }

    function detach() {
        generation += 1;
        clearTimeout(retryTimer);
        if (room && currentListener) room.child('compareFirst/current').off('value', currentListener);
        currentListener = null;
        room = null;
        document.getElementById('compareFirstView')?.classList.add('hidden');
    }
    window.detachOpennessComparison = detach;

    function classify(a, b) {
        a = a.toUpperCase();
        b = b.toUpperCase();
        if (a === 'N' || b === 'N') return 'Not for me';
        if (a === 'M' || b === 'M') return 'Maybe';
        return 'Matching yes';
    }
    window.classifyOpennessAnswers = classify;

    function classifyExperience(a, b) {
        if (a === 'P' || b === 'P') return 'Not shared';
        if (a === 'H' && b === 'H') return 'Both have';
        if (a === 'N' && b === 'N') return 'Neither has';
        return 'Different experiences';
    }

    const rolePairs = [
        ['sexual-v2-12', 'sexual-v2-13'], ['sexual-v2-14', 'sexual-v2-15'],
        ['sexual-v2-16', 'sexual-v2-17'], ['sexual-v2-24', 'sexual-v2-25'],
        ['sexual-v2-31', 'sexual-v2-32'], ['sexual-v2-34', 'sexual-v2-35'],
        ['sexual-v2-36', 'sexual-v2-37'], ['sexual-v2-38', 'sexual-v2-39'],
        ['sexual-v2-44', 'sexual-v2-45'], ['sexual-v2-46', 'sexual-v2-47'],
        ['sexual-v2-51', 'sexual-v2-52'], ['sexual-v2-53', 'sexual-v2-54'],
        ['sexual-v2-55', 'sexual-v2-56'], ['sexual-v2-57', 'sexual-v2-58'],
        ['sexual-v2-59', 'sexual-v2-60'], ['sexual-v2-62', 'sexual-v2-63'],
        ['sexual-v2-64', 'sexual-v2-65'], ['sexual-v2-68', 'sexual-v2-69'],
        ['sexual-v2-85', 'sexual-v2-86'], ['sexual-v2-87', 'sexual-v2-88'],
        ['sexual-v2-89', 'sexual-v2-90'], ['sexual-v2-99', 'sexual-v2-100'],
        ['sexual-v2-101', 'sexual-v2-102'], ['sexual-v2-111', 'sexual-v2-112'],
        ['sexual-v2-113', 'sexual-v2-114'], ['sexual-v2-119', 'sexual-v2-120'],
        ['sexual-v2-124', 'sexual-v2-125'], ['sexual-v2-128', 'sexual-v2-129'],
        ['sexual-v2-132', 'sexual-v2-133'], ['sexual-v2-135', 'sexual-v2-136']
    ];

    function selectQuestions(bank, length, seed) {
        const questions = bank.slice();
        let state = seed;
        for (let i = questions.length - 1; i > 0; i--) {
            state = (state * 48271) % 2147483647;
            const j = state % (i + 1);
            [questions[i], questions[j]] = [questions[j], questions[i]];
        }
        return questions.slice(0, length);
    }

    function results(view, questions, own, partner, type, fromHistory = false) {
        const experience = type === 'experience' || type === 'experience-v2';
        const answerLabels = experience ? experienceLabels : labels;
        const classifyAnswer = experience ? classifyExperience : classify;
        const groups = experience
            ? ['Both have', 'Neither has', 'Different experiences', 'Not shared']
            : ['Matching yes', 'Maybe', 'Not for me'];
        const directionalIds = new Set(rolePairs.flat());
        const questionGroup = i => {
            const group = classifyAnswer(own[i], partner[i]);
            return group === 'Matching yes' && ['sexual-v3', 'sexual-v4'].includes(type) && directionalIds.has(questions[i].id)
                ? 'Same role yes' : group;
        };
        if (!experience && ['sexual-v3', 'sexual-v4'].includes(type)) groups.splice(1, 0, 'Same role yes');
        view.replaceChildren(element('h2', experience ? 'Never Have I Ever results' : 'Curious Together results'));
        view.append(element('p', experience
            ? 'Past experiences are not consent or an indication of what anyone wants now. Respect a choice not to share, and only discuss what feels comfortable.'
            : 'Your answers are a starting point for conversation, not consent or an obligation. A “Not for me” is a boundary to respect; preferences can change.'));
        if (!experience) view.append(element('p', 'Questions with a Not for me appear in that group first, followed by those with a Maybe. Same role yes means you both answered Yes to the same directional prompt, not necessarily complementary roles.'));
        const hasFantasy = type === 'sexual-v3' || type === 'sexual-v4';
        if (hasFantasy) view.append(element('p', 'Fantasies are also collected separately. A fantasy is not necessarily something someone wants to do.'));
        view.append(element('p', 'Open a group to review each question and both answers.'));
        if (hasFantasy) groups.push('Fantasies');
        for (const group of groups) {
            const indices = questions.map((_, i) => i).filter(i => group === 'Fantasies'
                ? own[i] !== own[i].toUpperCase() || partner[i] !== partner[i].toUpperCase()
                : questionGroup(i) === group);
            const section = element('details', '', `drawer-item comparison-result comparison-result-${group.toLowerCase().replace(/[^a-z]+/g, '-')}`);
            section.append(element('summary', `${group} (${indices.length})`));
            for (const i of indices) {
                const prompt = experience ? `Have you ever ${questions[i].prompt}?` : questions[i].prompt;
                const formatAnswer = answer => {
                    const marked = !experience && answer !== answer.toUpperCase();
                    return `${answerLabels[answer.toUpperCase()]}${marked ? ' (Fantasy)' : ''}`;
                };
                section.append(element('p', `${prompt} — You: ${formatAnswer(own[i])}; partner: ${formatAnswer(partner[i])}`));
            }
            view.append(section);
        }
        if (type === 'sexual-v3' || type === 'sexual-v4') {
            const byId = new Map(questions.map((question, index) => [question.id, index]));
            const complementary = [];
            for (const [first, second] of rolePairs) {
                if (!byId.has(first) || !byId.has(second)) continue;
                const a = byId.get(first);
                const b = byId.get(second);
                if (own[a].toUpperCase() === 'O' && partner[b].toUpperCase() === 'O') complementary.push(`You: ${questions[a].prompt}; partner: ${questions[b].prompt}`);
                if (own[b].toUpperCase() === 'O' && partner[a].toUpperCase() === 'O') complementary.push(`You: ${questions[b].prompt}; partner: ${questions[a].prompt}`);
            }
            const section = element('details', '', 'drawer-item comparison-result comparison-result-complementary');
            section.append(element('summary', `Complementary roles (${complementary.length})`));
            section.append(element('p', 'These are separate Yes answers about complementary roles, not consent or a plan. Only pairs included in this round are shown.'));
            complementary.forEach(text => section.append(element('p', text)));
            view.append(section);
        }
        if (fromHistory) view.append(button('Back to history', () => window.openComparisonHistory()));
        view.append(button('Back to home', showHomeView));
    }

    async function renderSession(sessionId, token, fromHistory = false) {
        const view = document.getElementById('compareFirstView');
        const sessionRoom = room;
        const uid = window.firebase?.auth().currentUser?.uid;
        if (!uid || !sessionRoom) throw new Error('You must be signed in to your room.');
        const type = (await sessionRoom.child(`compareFirst/sessions/${sessionId}/type`).once('value')).val();
        if (!type) {
            if (token === generation && sessionRoom === room) {
                view.replaceChildren(element('h2', 'Result deleted'), element('p', 'This saved round was deleted after both partners approved. You can start another game from the Room menu.'));
                view.append(button('Back to home', showHomeView));
            }
            return;
        }
        const bankType = ['sexual-v3', 'sexual-v4'].includes(type) ? 'sexual-v2' : type === 'relationship-v2' ? 'relationship' : type === 'experience-v2' ? 'experience' : type;
        let questions = (await loadBank())[bankType];
        if (!questions) throw new Error('The question set is not available.');
        if (['sexual-v4', 'relationship-v2', 'experience-v2'].includes(type)) {
            const meta = (await sessionRoom.child(`compareFirst/history/${sessionId}`).once('value')).val();
            if (!meta || meta.type !== type || !Number.isInteger(meta.length) || meta.length < 1 || meta.length > questions.length
                || !Number.isInteger(meta.seed) || meta.seed < 1 || meta.seed > 2147483647) throw new Error('The saved question selection is invalid.');
            questions = selectQuestions(questions, meta.length, meta.seed);
        }
        const experience = type === 'experience' || type === 'experience-v2';
        const supportsFantasy = type === 'sexual-v3' || type === 'sexual-v4';
        const answerLabels = experience ? experienceLabels : labels;
        const validAnswers = experience ? /^[HNP]*$/ : supportsFantasy ? /^[OMNomn]*$/ : /^[OMN]*$/;
        if (token !== generation || sessionRoom !== room) return;
        const otherRole = window.currentRoomRole === 'host' ? 'partner' : 'host';
        const partnerUid = (await sessionRoom.child(`members/${otherRole}`).once('value')).val();
        if (!partnerUid) throw new Error('Your partner must be in the room.');
        const answerRef = sessionRoom.child(`compareFirst/sessions/${sessionId}/answers/${uid}`);
        const partnerRef = sessionRoom.child(`compareFirst/sessions/${sessionId}/answers/${partnerUid}`);
        const storedAnswer = (await answerRef.once('value')).val();
        if (token !== generation || sessionRoom !== room) return;
        const key = draftKey(sessionId, uid);
        const fantasyKey = `${key}_fantasy`;
        let draft = storedAnswer || readStoredValue(key, '');
        if (typeof draft !== 'string' || !validAnswers.test(draft) || draft.length > questions.length
            || (storedAnswer && draft.length !== questions.length)) {
            throw new Error('Saved answers do not match this question set.');
        }

        function goBack() {
            const next = draft.slice(0, -1);
            try {
                if (supportsFantasy) {
                    const last = draft[draft.length - 1];
                    localStorage.setItem(fantasyKey, `${next.length}:${last !== last.toUpperCase() ? '1' : '0'}`);
                }
                localStorage.setItem(key, next);
                draft = next;
                renderQuestion();
            } catch (error) {
                report(error);
            }
        }

        async function waitForPartner() {
            if (token !== generation || sessionRoom !== room) return;
            try {
                const partner = (await partnerRef.once('value')).val();
                if (token !== generation || sessionRoom !== room) return;
                if (typeof partner === 'string' && partner.length === questions.length && validAnswers.test(partner)) {
                    results(view, questions, draft, partner, type, fromHistory);
                    return;
                }
                if (partner !== null) throw new Error('Your partner’s answers do not match this question set.');
            } catch (error) {
                if (error.code !== 'PERMISSION_DENIED') {
                    report(error);
                    return;
                }
            }
            retryTimer = setTimeout(waitForPartner, 3000);
        }

        function renderQuestion() {
            if (token !== generation || sessionRoom !== room) return;
            view.replaceChildren(element('h2', experience ? 'Never Have I Ever' : `Curious Together · ${bankType === 'relationship' ? 'Non-sexual' : 'Sexual'}`));
            if (fromHistory && !storedAnswer) throw new Error('You have not completed this round.');
            if (storedAnswer) {
                view.append(element('p', 'Your answers are saved privately. Waiting for your partner to finish.'));
                waitForPartner();
                return;
            }
            if (draft.length === questions.length) {
                view.append(element('p', 'You answered every question. Submit to save your choices privately. You can go back before submitting.'));
                view.append(button('Back', goBack));
                const submit = button('Submit answers', async () => {
                    submit.disabled = true;
                    try {
                        await answerRef.set(draft);
                        localStorage.removeItem(key);
                        if (supportsFantasy) localStorage.removeItem(fantasyKey);
                        view.replaceChildren(element('h2', 'Answers submitted'), element('p', 'Waiting for your partner to finish. Your answers remain private until both of you submit.'));
                        waitForPartner();
                    } catch (error) {
                        submit.disabled = false;
                        report(error);
                    }
                }, 'btn-primary');
                view.append(submit);
                return;
            }
            view.append(element('p', experience
                ? `Question ${draft.length + 1} of ${questions.length} · Have you ever…`
                : `Question ${draft.length + 1} of ${questions.length} · Would you be interested in trying this?`));
            view.append(element('h3', questions[draft.length].prompt));
            view.append(element('p', experience
                ? 'Answer about your past, with or without your current partner. You can choose not to share.'
                : 'Choose what feels right for you. Maybe is not a commitment; either partner can change their mind.'));
            let fantasy = null;
            if (supportsFantasy) {
                const fantasyLabel = element('label', '', 'comparison-fantasy');
                fantasy = element('input');
                fantasy.type = 'checkbox';
                fantasy.checked = readStoredValue(fantasyKey, '') === `${draft.length}:1`;
                fantasy.onchange = () => {
                    try {
                        localStorage.setItem(fantasyKey, `${draft.length}:${fantasy.checked ? '1' : '0'}`);
                    } catch (error) {
                        fantasy.checked = !fantasy.checked;
                        report(error);
                    }
                };
                fantasyLabel.append(fantasy, document.createTextNode(' This is a fantasy of mine'));
                view.append(fantasyLabel);
            }
            for (const [value, label] of Object.entries(answerLabels)) {
                view.append(button(label, () => {
                    const next = draft + (fantasy?.checked ? value.toLowerCase() : value);
                    try {
                        localStorage.setItem(key, next);
                        draft = next;
                        renderQuestion();
                    } catch (error) {
                        report(error);
                    }
                }, 'btn-primary'));
            }
            if (draft.length) view.append(button('Back', goBack));
        }
        showView();
        renderQuestion();
    }

    window.attachOpennessComparison = () => {
        detach();
        room = window.roomRef;
        if (!room) return;
        showIncomingSession();
        const view = document.getElementById('compareFirstView');
        view.replaceChildren(element('p', 'Loading comparison game…'));
        currentListener = snapshot => {
            const sessionId = snapshot.val();
            const token = ++generation;
            clearTimeout(retryTimer);
            showIncomingSession();
            if (!sessionId) {
                report(new Error('No comparison session found.'));
                return;
            }
            renderSession(sessionId, token).catch(report);
        };
        room.child('compareFirst/current').on('value', currentListener, report);
    };

    window.openComparisonHistory = async () => {
        if (!window.roomRef || !isSeatedRoomMember()) {
            showToast('Connect to your room to view comparison history.');
            return;
        }
        detach();
        room = window.roomRef;
        const historyRoom = room;
        const token = ++generation;
        showIncomingSession();
        const view = document.getElementById('compareFirstView');
        view.replaceChildren(element('h2', 'Comparison history'), element('p', 'Loading saved rounds…'));
        let initialSnapshot = true;
        currentListener = snapshot => {
            if (initialSnapshot) {
                initialSnapshot = false;
                return;
            }
            const sessionId = snapshot.val();
            if (!sessionId) return;
            const sessionToken = ++generation;
            clearTimeout(retryTimer);
            showIncomingSession();
            view.replaceChildren(element('p', 'Loading comparison game…'));
            renderSession(sessionId, sessionToken).catch(report);
        };
        historyRoom.child('compareFirst/current').on('value', currentListener, report);
        try {
            const uid = window.firebase?.auth().currentUser?.uid;
            if (!uid) throw new Error('Sign in to your room to view history.');
            const otherRole = window.currentRoomRole === 'host' ? 'partner' : 'host';
            const partnerUid = (await historyRoom.child(`members/${otherRole}`).once('value')).val();
            if (!partnerUid) throw new Error('Your partner is not a member of this room.');
            const entries = (await historyRoom.child('compareFirst/history').once('value')).val() || {};
            const completed = [];
            const stale = [];
            for (const [id, meta] of Object.entries(entries).sort((a, b) => b[1].createdAt - a[1].createdAt)) {
                if (!(await historyRoom.child(`compareFirst/sessions/${id}/type`).once('value')).exists()) {
                    stale.push(id);
                    continue;
                }
                const answers = historyRoom.child(`compareFirst/sessions/${id}/answers`);
                if (!(await answers.child(uid).once('value')).exists()) continue;
                let partnerAnswer;
                try {
                    partnerAnswer = await answers.child(partnerUid).once('value');
                } catch (error) {
                    if (error.code === 'PERMISSION_DENIED') continue;
                    throw error;
                }
                if (!partnerAnswer.exists()) continue;
                const votes = (await historyRoom.child(`compareFirst/sessions/${id}/deleteVotes`).once('value')).val() || {};
                completed.push({ id, meta, votes });
            }
            if (token !== generation || room !== historyRoom) return;
            view.replaceChildren(element('h2', 'Comparison history'));
            view.append(element('p', 'Completed rounds stay in this room until both partners approve deletion. Firebase administrators can access saved answers.'));
            for (const id of stale) {
                const cleanup = button('Finish removing a deleted result', async () => {
                    cleanup.disabled = true;
                    try {
                        await historyRoom.child(`compareFirst/history/${id}`).remove();
                        await window.openComparisonHistory();
                    } catch (error) {
                        cleanup.disabled = false;
                        report(error);
                    }
                });
                view.append(element('p', 'A deleted result still has an index entry. Finish removing it below.'), cleanup);
            }
            if (!completed.length) view.append(element('p', 'No completed rounds have been saved yet.'));
            for (const { id, meta, votes } of completed) {
                const title = meta.type === 'experience-v2' ? 'Never Have I Ever' : meta.type === 'sexual-v4' ? 'Curious Together · Sexual' : 'Curious Together · Non-sexual';
                const card = element('section', '', 'drawer-item');
                card.append(element('h3', title), element('p', `${new Date(meta.createdAt).toLocaleDateString()} · ${meta.length} questions`));
                card.append(button('Review answers', () => {
                    const reviewToken = ++generation;
                    clearTimeout(retryTimer);
                    view.replaceChildren(element('p', 'Loading results…'));
                    renderSession(id, reviewToken, true).catch(report);
                }));
                const approvedByMe = votes[uid] === true;
                const approvedByPartner = votes[partnerUid] === true;
                card.append(element('p', approvedByMe
                    ? approvedByPartner ? 'Both partners approved deletion.' : 'You requested deletion. Waiting for your partner.'
                    : approvedByPartner ? 'Your partner requested deletion.' : 'Both partners must approve deletion.'));
                const deleteButton = button(approvedByMe && approvedByPartner ? 'Finish deletion' : approvedByMe ? 'Withdraw deletion request' : approvedByPartner ? 'Approve deletion' : 'Request deletion', async () => {
                    if (!confirm(approvedByMe && !approvedByPartner ? 'Withdraw your request to delete this result?' : 'Approve deleting this result for both partners?')) return;
                    deleteButton.disabled = true;
                    try {
                        const session = historyRoom.child(`compareFirst/sessions/${id}`);
                        const vote = session.child(`deleteVotes/${uid}`);
                        if (approvedByMe && !approvedByPartner) {
                            await vote.remove();
                        } else {
                            if (!approvedByMe) await vote.set(true);
                            const freshVotes = (await session.child('deleteVotes').once('value')).val() || {};
                            if (freshVotes[uid] === true && freshVotes[partnerUid] === true) {
                                await session.remove();
                                await historyRoom.child(`compareFirst/history/${id}`).remove();
                            }
                        }
                        await window.openComparisonHistory();
                    } catch (error) {
                        deleteButton.disabled = false;
                        report(error);
                    }
                });
                card.append(deleteButton);
                view.append(card);
            }
            view.append(button('Back to home', showHomeView));
        } catch (error) {
            if (token === generation && room === historyRoom) report(error);
        }
    };

    async function startSession(type, title, start, lengthInput) {
        start.disabled = true;
        try {
            const count = Number(lengthInput.value);
            const max = type === 'sexual-v4' ? 140 : type === 'relationship-v2' ? 80 : 100;
            if (!Number.isInteger(count) || count < 1 || count > max) throw new Error(`Choose a whole number from 1 to ${max}.`);
            await loadBank();
            if (!(await confirmRoomSwitch(title))) {
                start.disabled = false;
                return;
            }
            const sessionId = createCardRoundId();
            await window.roomRef.child(`compareFirst/sessions/${sessionId}/type`).set(type);
            await window.roomRef.child(`compareFirst/history/${sessionId}`).set({
                type, length: count, seed: Math.floor(Math.random() * 2147483646) + 1,
                createdAt: firebase.database.ServerValue.TIMESTAMP
            });
            await window.roomRef.child('compareFirst/current').set(sessionId);
            await window.roomRef.child('gameMode').set('compare-first');
            if (!currentListener) window.attachOpennessComparison();
        } catch (error) {
            start.disabled = false;
            report(error);
        }
    }

    window.openCompareFirstSetup = (experience = false) => {
        if (!window.roomRef || !isSeatedRoomMember() || !partnerConnected) {
            showToast(`Connect both partners in a room to play ${experience ? 'Never Have I Ever' : 'Curious Together'}.`);
            document.getElementById('appNavConnect')?.click();
            return;
        }
        showView();
        const view = document.getElementById('compareFirstView');
        if (experience) {
            view.replaceChildren(element('h2', 'Never Have I Ever'));
            view.append(element('p', 'Explore past sexual experiences, with or without your current partner. Results appear after both of you submit; past experience is not consent.'));
            const length = lengthControl(view, 100);
            const start = button('Start Never Have I Ever', () => startSession('experience-v2', 'Never Have I Ever', start, length), 'btn-primary');
            view.append(start, button('Back to home', showHomeView));
            return;
        }
        view.replaceChildren(element('h2', 'Curious Together'));
        view.append(element('p', 'Choose one set. Each of you answers privately; results appear only when both have finished. You can change your mind at any time.'));
        for (const [type, name, max] of [['relationship-v2', 'Non-sexual', 80], ['sexual-v4', 'Sexual', 140]]) {
            view.append(element('h3', name));
            const length = lengthControl(view, max);
            const start = button(`${name} questions`, () => startSession(type, `Curious Together: ${name}`, start, length), 'btn-primary');
            view.append(start);
        }
        view.append(button('Back to home', showHomeView));
    };

    function lengthControl(view, max) {
        const label = element('label', `Number of questions (1–${max})`);
        const input = element('input');
        input.type = 'number';
        input.min = '1';
        input.max = String(max);
        input.step = '1';
        input.value = String(max);
        label.append(input);
        view.append(label);
        return input;
    }
})();
