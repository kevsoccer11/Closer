(() => {
    const labels = { O: 'Yes', M: 'Maybe', N: 'Not for me' };
    const experienceLabels = { H: 'I have', N: 'I haven’t', P: 'Prefer not to say' };
    const questionCounts = { relationship: 80, sexual: 140, experience: 100 };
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
        const response = await fetch('compare-first-questions.json?v=493', { cache: 'no-store' });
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
        if (a === 'N' || b === 'N') return a === b ? 'Shared boundary' : 'Different boundaries';
        if (a === 'O' && b === 'O') return 'Both open';
        return 'Possibility to discuss';
    }
    window.classifyOpennessAnswers = classify;

    function classifyExperience(a, b) {
        if (a === 'P' || b === 'P') return 'Not shared';
        if (a === 'H' && b === 'H') return 'Both have';
        if (a === 'N' && b === 'N') return 'Neither has';
        return 'Different experiences';
    }

    function results(view, questions, own, partner, type) {
        const experience = type === 'experience';
        const answerLabels = experience ? experienceLabels : labels;
        const classifyAnswer = experience ? classifyExperience : classify;
        const groups = experience
            ? ['Both have', 'Neither has', 'Different experiences', 'Not shared']
            : ['Both open', 'Shared boundary', 'Possibility to discuss', 'Different boundaries'];
        view.replaceChildren(element('h2', experience ? 'Never Have I Ever results' : 'Curious Together results'));
        view.append(element('p', experience
            ? 'Past experiences are not consent or an indication of what anyone wants now. Respect a choice not to share, and only discuss what feels comfortable.'
            : 'Your answers are a starting point for conversation, not consent or an obligation. A “Not for me” is a boundary to respect; preferences can change.'));
        for (const group of groups) {
            const indices = questions.map((_, i) => i).filter(i => classifyAnswer(own[i], partner[i]) === group);
            const section = element('section', '', 'drawer-item');
            section.append(element('h3', `${group} (${indices.length})`));
            for (const i of indices) {
                const prompt = experience ? `Have you ever ${questions[i].prompt}?` : questions[i].prompt;
                section.append(element('p', `${prompt} — You: ${answerLabels[own[i]]}; partner: ${answerLabels[partner[i]]}`));
            }
            view.append(section);
        }
        view.append(button('Back to home', showHomeView));
    }

    async function renderSession(sessionId, token) {
        const view = document.getElementById('compareFirstView');
        const sessionRoom = room;
        const uid = window.firebase?.auth().currentUser?.uid;
        if (!uid || !sessionRoom) throw new Error('You must be signed in to your room.');
        const type = (await sessionRoom.child(`compareFirst/sessions/${sessionId}/type`).once('value')).val();
        const questions = (await loadBank())[type];
        if (!questions) throw new Error('The question set is not available.');
        const experience = type === 'experience';
        const answerLabels = experience ? experienceLabels : labels;
        const validAnswers = experience ? /^[HNP]*$/ : /^[OMN]*$/;
        if (token !== generation || sessionRoom !== room) return;
        const otherRole = window.currentRoomRole === 'host' ? 'partner' : 'host';
        const partnerUid = (await sessionRoom.child(`members/${otherRole}`).once('value')).val();
        if (!partnerUid) throw new Error('Your partner must be in the room.');
        const answerRef = sessionRoom.child(`compareFirst/sessions/${sessionId}/answers/${uid}`);
        const partnerRef = sessionRoom.child(`compareFirst/sessions/${sessionId}/answers/${partnerUid}`);
        const storedAnswer = (await answerRef.once('value')).val();
        if (token !== generation || sessionRoom !== room) return;
        const key = draftKey(sessionId, uid);
        let draft = storedAnswer || readStoredValue(key, '');
        if (typeof draft !== 'string' || !validAnswers.test(draft) || draft.length > questions.length
            || (storedAnswer && draft.length !== questions.length)) {
            throw new Error('Saved answers do not match this question set.');
        }

        async function waitForPartner() {
            if (token !== generation || sessionRoom !== room) return;
            try {
                const partner = (await partnerRef.once('value')).val();
                if (token !== generation || sessionRoom !== room) return;
                if (typeof partner === 'string' && partner.length === questions.length && validAnswers.test(partner)) {
                    results(view, questions, draft, partner, type);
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
            view.replaceChildren(element('h2', experience ? 'Never Have I Ever' : `Curious Together · ${type === 'sexual' ? 'Sexual' : 'Non-sexual'}`));
            if (storedAnswer) {
                view.append(element('p', 'Your answers are saved privately. Waiting for your partner to finish.'));
                waitForPartner();
                return;
            }
            if (draft.length === questions.length) {
                view.append(element('p', 'You answered every question. Submit to save your choices privately. You can go back before submitting.'));
                view.append(button('Back', () => {
                    const next = draft.slice(0, -1);
                    try {
                        localStorage.setItem(key, next);
                        draft = next;
                        renderQuestion();
                    } catch (error) {
                        report(error);
                    }
                }));
                const submit = button('Submit answers', async () => {
                    submit.disabled = true;
                    try {
                        await answerRef.set(draft);
                        localStorage.removeItem(key);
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
            for (const [value, label] of Object.entries(answerLabels)) {
                view.append(button(label, () => {
                    const next = draft + value;
                    try {
                        localStorage.setItem(key, next);
                        draft = next;
                        renderQuestion();
                    } catch (error) {
                        report(error);
                    }
                }, 'btn-primary'));
            }
            if (draft.length) view.append(button('Back', () => {
                const next = draft.slice(0, -1);
                try {
                    localStorage.setItem(key, next);
                    draft = next;
                    renderQuestion();
                } catch (error) {
                    report(error);
                }
            }));
        }
        showView();
        renderQuestion();
    }

    window.attachOpennessComparison = () => {
        detach();
        room = window.roomRef;
        if (!room) return;
        showView();
        const view = document.getElementById('compareFirstView');
        view.replaceChildren(element('p', 'Loading comparison game…'));
        currentListener = snapshot => {
            const sessionId = snapshot.val();
            const token = ++generation;
            clearTimeout(retryTimer);
            if (!sessionId) {
                report(new Error('No comparison session found.'));
                return;
            }
            renderSession(sessionId, token).catch(report);
        };
        room.child('compareFirst/current').on('value', currentListener, report);
    };

    async function startSession(type, title, start) {
        start.disabled = true;
        try {
            await loadBank();
            if (!(await confirmRoomSwitch(title))) {
                start.disabled = false;
                return;
            }
            const sessionId = createCardRoundId();
            await window.roomRef.child(`compareFirst/sessions/${sessionId}/type`).set(type);
            await window.roomRef.child('compareFirst/current').set(sessionId);
            await window.roomRef.child('gameMode').set('compare-first');
        } catch (error) {
            start.disabled = false;
            report(error);
        }
    }

    window.openCompareFirstSetup = (experience = false) => {
        if (!window.roomRef || !isSeatedRoomMember() || !partnerConnected) {
            showToast(`Connect both partners in a room to play ${experience ? 'Never Have I Ever' : 'Curious Together'}.`);
            return;
        }
        showView();
        const view = document.getElementById('compareFirstView');
        if (experience) {
            view.replaceChildren(element('h2', 'Never Have I Ever'));
            view.append(element('p', 'Explore 100 questions about past sexual experiences, with or without your current partner. Answer privately or choose not to share. Results appear after both of you submit; past experience is not consent.'));
            const start = button('Start Never Have I Ever', () => startSession('experience', 'Never Have I Ever', start), 'btn-primary');
            view.append(start, button('Back to home', showHomeView));
            return;
        }
        view.replaceChildren(element('h2', 'Curious Together'));
        view.append(element('p', 'Choose one set. Each of you answers privately; results appear only when both have finished. You can change your mind at any time.'));
        for (const [type, name] of [['relationship', 'Non-sexual'], ['sexual', 'Sexual']]) {
            const start = button(`${name} questions`, () => startSession(type, `Curious Together: ${name}`, start), 'btn-primary');
            view.append(start);
        }
        view.append(button('Back to home', showHomeView));
    };
})();
