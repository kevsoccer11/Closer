(() => {
    const labels = { O: 'Yes', M: 'Maybe', N: 'Not for me' };
    const experienceLabels = { H: 'I have', N: 'I haven’t', P: 'Prefer not to say' };
    const questionCounts = { relationship: 93, sexual: 140, 'sexual-v2': 319, experience: 100, 'experience-lighthearted': 30, 'experience-original': 275, 'experience-added': 309 };
    const experienceCategories = [
        ['sexual', 'Sexual experiences'], ['lighthearted', 'Lighthearted'],
        ['romance', 'Romance'], ['embarrassing', 'Embarrassing Confessions'],
        ['travel', 'Travel & Adventure'], ['food', 'Food & Drink'],
        ['firsts', 'Firsts & Milestones'], ['relationships', 'Relationship Realities'],
        ['silly', 'Silly & Absurd'], ['spicy', 'Flirting & Attraction'],
        ['social', 'Social Media & Modern Life'], ['deep', 'Deep & Surprising'],
        ['domestic', 'Domestic Life & Habits']
    ];
    window.getExperienceCategories = () => experienceCategories.map(([id, name]) => [id, name]);
    const legacySexualCount = 140;
    const legacyRelationshipCount = 80;
    const retiredQuestions = new Set([
        151, 152, 155, 156, 159, 160, 163, 164, 165, 166, 167, 168,
        169, 170, 177, 178, 179, 180, 181, 182, 191, 192, 200, 201,
        206, 262, 213, 214, 215, 216, 217, 218, 221, 222, 223, 224, 225
    ].map(id => `sexual-v2-${id}`));
    let room = null;
    let currentListener = null;
    let submittedListener = null;
    let submittedRef = null;
    let retryTimer = null;
    let generation = 0;
    let progressGeneration = 0;
    let bank = null;
    let legacyBank = null;

    function showView() {
        document.body.classList.remove('landing');
        ['homeView', 'exploreView', 'guessMeView'].forEach(id => document.getElementById(id)?.classList.add('hidden'));
        document.querySelector('main')?.classList.add('hidden');
        document.querySelector('.response-section')?.classList.add('hidden');
        document.getElementById('compareFirstView').classList.remove('hidden');
    }

    function showIncomingSession() {
        window.closeIncomingRoomOverlays?.();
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
        const files = ['curious-together-questions.json', 'never-have-i-ever-questions.json', 'compare-first-questions.json'];
        const banks = await Promise.all(files.map(async file => {
            const version = file === 'compare-first-questions.json' ? '523' : file === 'curious-together-questions.json' ? '3' : '2';
            const response = await fetch(`${file}?v=${version}`, { cache: 'no-store' });
            if (!response.ok) throw new Error(`${file} returned ${response.status}`);
            return response.json();
        }));
        const legacy = banks[2];
        const data = { ...banks[0], ...banks[1], sexual: legacy.sexual };
        const experienceBank = banks[1];
        if (Array.isArray(experienceBank.items)) {
            const experienceTypes = ['experience-lighthearted', 'experience-original', 'experience-added', 'experience'];
            const split = Object.fromEntries(experienceTypes.map(type => [type, []]));
            for (const question of experienceBank.items) {
                const type = question?.id?.startsWith('experience-gap-') ? 'experience-added'
                    : experienceTypes.find(candidate => question?.id?.startsWith(`${candidate}-`));
                if (!type) throw new Error('Invalid Never Have I Ever question ID');
                split[type].push(question);
            }
            delete data.items;
            Object.assign(data, split);
        }
        for (const type of Object.keys(questionCounts)) {
            const expected = ['experience-added', 'sexual-v2'].includes(type)
                ? data[type]?.length >= questionCounts[type] : data[type]?.length === questionCounts[type];
            if (!Array.isArray(data[type]) || !expected
                || data[type].some(question => typeof question.id !== 'string' || typeof question.prompt !== 'string')) {
                throw new Error(`Invalid ${type} question set`);
            }
        }
        for (const type of ['relationship', 'sexual', 'sexual-v2']) {
            if (!Array.isArray(legacy[type]) || legacy[type].some(question => typeof question.id !== 'string'
                || typeof question.prompt !== 'string')) throw new Error(`Invalid legacy ${type} question set`);
            if (new Set(data[type].map(question => question.id)).size !== data[type].length) {
                throw new Error(`Duplicate ${type} question IDs`);
            }
        }
        const originalCategories = experienceCategories.slice(2).map(([id]) => id);
        const original = data['experience-original'];
        const added = data['experience-added'];
        const experiences = [...data.experience, ...data['experience-lighthearted'], ...original, ...added];
        if (originalCategories.some(category => original.filter(question => question.category === category).length !== 25)
            || original.some(question => !originalCategories.includes(question.category))
            || added.some(question => !experienceCategories.some(([id]) => id === question.category))
            || new Set(experiences.map(question => question.id)).size !== experiences.length) {
            throw new Error('Invalid Never Have I Ever categories or question IDs');
        }
        questionCounts['experience-added'] = added.length;
        questionCounts['sexual-v2'] = data['sexual-v2'].length;
        legacyBank = legacy;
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
        if (submittedRef && submittedListener) submittedRef.off('value', submittedListener);
        submittedRef = null;
        submittedListener = null;
        currentListener = null;
        room = null;
        document.getElementById('compareFirstView')?.classList.add('hidden');
    }
    window.detachOpennessComparison = detach;

    function watchSubmitted(sessionId) {
        if (submittedRef && submittedListener) submittedRef.off('value', submittedListener);
        submittedRef = null;
        submittedListener = null;
        if (!room || !sessionId) return;
        submittedRef = room.child(`compareFirst/sessions/${sessionId}/submitted`);
        submittedListener = () => window.refreshComparisonResume();
        submittedRef.on('value', submittedListener, error => {
            console.error('Could not monitor comparison submission status:', error);
            showToast('Could not update your partner’s submission status.');
        });
    }

    window.refreshComparisonResume = async () => {
        const request = ++progressGeneration;
        const card = document.getElementById('comparisonResumeCard');
        if (!card) return;
        const activeRoom = window.roomRef;
        card.classList.add('hidden');
        if (!activeRoom || !isSeatedRoomMember() || currentRoomGameMode !== 'compare-first') return;
        try {
            const uid = window.firebase.auth().currentUser.uid;
            const id = (await activeRoom.child('compareFirst/current').once('value')).val();
            if (!id) return;
            const type = (await activeRoom.child(`compareFirst/sessions/${id}/type`).once('value')).val();
            if (!type) return;
            const data = await loadBank();
            const meta = ['sexual-v4', 'relationship-v2', 'experience-v2', 'sexual-v5', 'relationship-v3', 'experience-v3', 'experience-v4', 'custom-v1'].includes(type)
                ? (await activeRoom.child(`compareFirst/history/${id}`).once('value')).val() : null;
            const questions = meta ? questionsForMetadata(data, meta) : questionsForType(data, type);
            if (!questions) throw new Error('The saved question set is not available.');
            const otherRole = window.currentRoomRole === 'host' ? 'partner' : 'host';
            const partnerUid = (await activeRoom.child(`members/${otherRole}`).once('value')).val();
            const own = (await activeRoom.child(`compareFirst/sessions/${id}/answers/${uid}`).once('value')).val();
            const submitted = (await activeRoom.child(`compareFirst/sessions/${id}/submitted`).once('value')).val() || {};
            let partnerDone = Boolean(submitted[partnerUid]);
            if (own && partnerUid && !partnerDone) {
                try {
                    partnerDone = (await activeRoom.child(`compareFirst/sessions/${id}/answers/${partnerUid}`).once('value')).exists();
                } catch (error) {
                    if (error.code !== 'PERMISSION_DENIED') throw error;
                }
            }
            if (request !== progressGeneration || activeRoom !== window.roomRef || currentRoomGameMode !== 'compare-first') return;
            if (own && partnerDone) {
                const status = document.getElementById('comparisonRoomStatus');
                if (status) status.textContent = 'Both partners submitted. Open the game to review the results.';
                return;
            }
            const draft = own || readStoredValue(draftKey(id, uid), '');
            if (typeof draft !== 'string' || draft.length > questions.length) throw new Error('Your saved draft is invalid.');
            document.getElementById('comparisonResumeTitle').textContent = type.startsWith('experience') ? 'Never Have I Ever' : `Curious Together · ${setName(type)}`;
            const summary = `You: ${draft.length} of ${questions.length}${own ? ' · Submitted' : ''} · Partner: ${partnerDone ? 'Submitted' : 'Not yet confirmed'}`;
            document.getElementById('comparisonResumeStatus').textContent = summary;
            const status = document.getElementById('comparisonRoomStatus');
            if (status) status.textContent = summary;
            card.classList.remove('hidden');
        } catch (error) {
            console.error('Could not load comparison progress:', error);
            showToast('Could not load comparison progress. Check your connection.');
        }
    };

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
        ['sexual-v2-132', 'sexual-v2-133'], ['sexual-v2-135', 'sexual-v2-136'],
        ['sexual-v2-141', 'sexual-v2-142'], ['sexual-v2-143', 'sexual-v2-144'],
        ['sexual-v2-145', 'sexual-v2-146'], ['sexual-v2-147', 'sexual-v2-148'],
        ['sexual-v2-149', 'sexual-v2-150'], ['sexual-v2-151', 'sexual-v2-152'],
        ['sexual-v2-153', 'sexual-v2-154'], ['sexual-v2-155', 'sexual-v2-156'],
        ['sexual-v2-157', 'sexual-v2-158'], ['sexual-v2-159', 'sexual-v2-160'],
        ['sexual-v2-161', 'sexual-v2-162'], ['sexual-v2-163', 'sexual-v2-164'],
        ['sexual-v2-165', 'sexual-v2-166'], ['sexual-v2-167', 'sexual-v2-168'],
        ['sexual-v2-169', 'sexual-v2-170'], ['sexual-v2-171', 'sexual-v2-172'],
        ['sexual-v2-173', 'sexual-v2-174'], ['sexual-v2-175', 'sexual-v2-176'],
        ['sexual-v2-177', 'sexual-v2-178'], ['sexual-v2-179', 'sexual-v2-180'],
        ['sexual-v2-181', 'sexual-v2-182'], ['sexual-v2-183', 'sexual-v2-184'],
        ['sexual-v2-185', 'sexual-v2-186'], ['sexual-v2-187', 'sexual-v2-188'],
        ['sexual-v2-189', 'sexual-v2-190'], ['sexual-v2-191', 'sexual-v2-192'],
        ['sexual-v2-193', 'sexual-v2-194'], ['sexual-v2-195', 'sexual-v2-196'],
        ['sexual-v2-197', 'sexual-v2-198'], ['sexual-v2-200', 'sexual-v2-201'],
        ['sexual-v2-202', 'sexual-v2-203'], ['sexual-v2-207', 'sexual-v2-208'],
        ['sexual-v2-209', 'sexual-v2-210'], ['sexual-v2-211', 'sexual-v2-212'],
        ['sexual-v2-213', 'sexual-v2-214'], ['sexual-v2-215', 'sexual-v2-216'],
        ['sexual-v2-217', 'sexual-v2-218'], ['sexual-v2-219', 'sexual-v2-220'],
        ['sexual-v2-221', 'sexual-v2-222'], ['sexual-v2-223', 'sexual-v2-224'],
        ['sexual-v2-228', 'sexual-v2-229'], ['sexual-v2-230', 'sexual-v2-231'],
        ['sexual-v2-232', 'sexual-v2-233'], ['sexual-v2-235', 'sexual-v2-236'],
        ['sexual-v2-245', 'sexual-v2-246'], ['sexual-v2-249', 'sexual-v2-250'],
        ['sexual-v2-252', 'sexual-v2-253'], ['sexual-v2-19', 'sexual-v2-254'],
        ['sexual-v2-20', 'sexual-v2-255'], ['sexual-v2-30', 'sexual-v2-256'],
        ['sexual-v2-80', 'sexual-v2-257'], ['sexual-v2-110', 'sexual-v2-258'],
        ['sexual-v2-116', 'sexual-v2-259'], ['sexual-v2-118', 'sexual-v2-260'],
        ['sexual-v2-205', 'sexual-v2-261'], ['sexual-v2-206', 'sexual-v2-262'],
        ['sexual-v2-247', 'sexual-v2-263'], ['sexual-v2-66', 'sexual-v2-67'],
        ['sexual-v2-82', 'sexual-v2-96'], ['sexual-v2-122', 'sexual-v2-123'],
        ['sexual-v2-130', 'sexual-v2-131'],
        ['sexual-v2-264', 'sexual-v2-265'], ['sexual-v2-266', 'sexual-v2-267'],
        ['sexual-v2-268', 'sexual-v2-269'], ['sexual-v2-270', 'sexual-v2-271'],
        ['sexual-v2-272', 'sexual-v2-273'], ['sexual-v2-274', 'sexual-v2-275'],
        ['sexual-v2-276', 'sexual-v2-277'], ['sexual-v2-278', 'sexual-v2-279'],
        ['sexual-v2-280', 'sexual-v2-281'], ['sexual-v2-282', 'sexual-v2-283'],
        ['sexual-v2-284', 'sexual-v2-285'], ['sexual-v2-286', 'sexual-v2-287'],
        ['sexual-v2-292', 'sexual-v2-293'], ['sexual-v2-294', 'sexual-v2-295'],
        ['sexual-v2-296', 'sexual-v2-297'], ['sexual-v2-298', 'sexual-v2-299'],
        ['sexual-v2-300', 'sexual-v2-301'], ['sexual-v2-302', 'sexual-v2-303'],
        ['sexual-v2-304', 'sexual-v2-305'], ['sexual-v2-306', 'sexual-v2-307'],
        ['sexual-v2-308', 'sexual-v2-309'], ['sexual-v2-310', 'sexual-v2-311'],
        ['relationship-05', 'relationship-81'], ['relationship-09', 'relationship-82'],
        ['relationship-10', 'relationship-83'], ['relationship-24', 'relationship-84'],
        ['relationship-29', 'relationship-85'], ['relationship-43', 'relationship-86'],
        ['relationship-45', 'relationship-87'], ['relationship-51', 'relationship-88'],
        ['relationship-56', 'relationship-89'], ['relationship-64', 'relationship-90'],
        ['relationship-66', 'relationship-91'], ['relationship-70', 'relationship-92'],
        ['relationship-78', 'relationship-93']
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

    function bankTypeFor(type) {
        return ['sexual-v3', 'sexual-v4', 'sexual-v5'].includes(type) ? 'sexual-v2' : ['relationship-v2', 'relationship-v3'].includes(type) ? 'relationship' : ['experience-v2', 'experience-v3', 'experience-v4'].includes(type) ? 'experience' : type;
    }

    function setName(type) {
        return type === 'custom-v1' ? 'Custom prompts' : bankTypeFor(type) === 'relationship' ? 'Life Together' : 'Bold & Intimate';
    }

    function questionsForType(data, type) {
        const questions = data[bankTypeFor(type)];
        if (type === 'experience-v4') return [...questions, ...data['experience-lighthearted'], ...data['experience-original'], ...data['experience-added']];
        if (questions && ['relationship', 'relationship-v2'].includes(type)) return legacyBank.relationship.slice(0, legacyRelationshipCount);
        return questions && ['sexual-v2', 'sexual-v3', 'sexual-v4'].includes(type)
            ? legacyBank['sexual-v2'].slice(0, legacySexualCount) : questions;
    }

    function questionsForMetadata(data, meta) {
        if (meta.type === 'custom-v1') {
            if (typeof meta.prompts !== 'string' || meta.prompts.length > 10000
                || !Number.isInteger(meta.length) || meta.length < 1 || meta.length > 50
                || !Number.isInteger(meta.seed) || meta.seed < 1 || meta.seed > 2147483647) {
                throw new Error('The saved custom prompts are invalid.');
            }
            const prompts = meta.prompts.split('\n');
            if (prompts.length !== meta.length || prompts.some(prompt => !prompt.trim() || prompt.length > 200)) {
                throw new Error('The saved custom prompts do not match this round.');
            }
            return prompts.map((prompt, index) => ({ id: `custom-${index + 1}`, prompt }));
        }
        const questions = questionsForType(data, meta.type);
        if (!questions || !Number.isInteger(meta.length) || meta.length < 1 || meta.length > questions.length
            || !Number.isInteger(meta.seed) || meta.seed < 1 || meta.seed > 2147483647) throw new Error('The saved question selection is invalid.');
        if (!meta.selection) {
            if (['sexual-v5', 'relationship-v3', 'experience-v3', 'experience-v4'].includes(meta.type)) throw new Error('The saved question selection is missing.');
            return selectQuestions(questions, meta.length, meta.seed);
        }
        const ids = meta.selection.split(',');
        const byId = new Map(questions.map(question => [question.id, question]));
        if (['sexual-v5', 'relationship-v3', 'experience-v4'].includes(meta.type)) {
            const archived = meta.type === 'experience-v4'
                ? [...legacyBank.experience, ...legacyBank['experience-lighthearted'], ...legacyBank['experience-original'], ...legacyBank['experience-added']]
                : legacyBank[bankTypeFor(meta.type)];
            for (const question of archived) {
                if (!byId.has(question.id)) byId.set(question.id, question);
            }
        }
        if (ids.length !== meta.length || new Set(ids).size !== ids.length || ids.some(id => !byId.has(id))) {
            throw new Error('The saved question selection is invalid.');
        }
        return ids.map(id => byId.get(id));
    }

    async function completedEntries(historyRoom, uid, partnerUid) {
        const entries = (await historyRoom.child('compareFirst/history').once('value')).val() || {};
        const completed = [];
        for (const [id, meta] of Object.entries(entries)) {
            const answers = historyRoom.child(`compareFirst/sessions/${id}/answers`);
            const own = await answers.child(uid).once('value');
            if (!own.exists()) continue;
            try {
                const partner = await answers.child(partnerUid).once('value');
                if (partner.exists()) completed.push({ id, meta, own: own.val(), partner: partner.val() });
            } catch (error) {
                if (error.code !== 'PERMISSION_DENIED') throw error;
            }
        }
        return completed;
    }

    function experiencePrompt(question, type) {
        return type === 'experience-v4'
            ? `Before you and your current partner were together, had you ever ${question.prompt}?`
            : `Have you ever ${question.prompt}?`;
    }

    function experienceDiscussionPrompts(own, partner) {
        if (own === 'P' || partner === 'P') return [];
        if (own === 'H' && partner === 'H') {
            return [
                'Is there a part of that experience you’d like to tell me about?',
                'What do you remember most about it, if anything?'
            ];
        }
        if (own !== partner) {
            return [
                'Would you like to share what happened, or would you rather move on?',
                'What, if anything, would you like your partner to understand about that experience?'
            ];
        }
        return [
            'Does this sound interesting, unappealing, or are you unsure? You can each answer for yourself; there is no expectation or plan.',
            'Is there anything about this experience you’d be curious to know more about? Either of you can pass.'
        ];
    }

    function appendNextRoundActions(view, experience) {
        view.append(button('Start another round', () => window.openCompareFirstSetup(experience), 'btn-primary'));
        view.append(button('Choose a different game', () => window.openRoundGameChooser()));
    }

    function results(view, questions, own, partner, type, sessionId, fromHistory = false) {
        const experience = ['experience', 'experience-v2', 'experience-v3', 'experience-v4'].includes(type);
        const answerLabels = experience ? experienceLabels : labels;
        const classifyAnswer = experience ? classifyExperience : classify;
        const groups = experience
            ? ['Both have', 'Neither has', 'Different experiences', 'Not shared']
            : ['Matching yes', 'Maybe', 'Not for me'];
        const hasRoles = ['sexual-v3', 'sexual-v4', 'sexual-v5', 'relationship', 'relationship-v2', 'relationship-v3'].includes(type);
        const currentRolePairs = ['sexual-v5', 'relationship-v3'].includes(type)
            ? rolePairs.filter(pair => {
                const bankName = pair[0].startsWith('relationship-') ? 'relationship' : 'sexual-v2';
                return pair.every(id => {
                    const current = bank[bankName].find(question => question.id === id);
                    const original = legacyBank[bankName].find(question => question.id === id);
                    return current && original && current.prompt === original.prompt;
                });
            }) : rolePairs;
        const directionalIds = new Set(currentRolePairs.flat());
        const questionGroup = i => {
            const group = classifyAnswer(own[i], partner[i]);
            return group === 'Matching yes' && hasRoles && directionalIds.has(questions[i].id)
                ? 'Same role yes' : group;
        };
        if (hasRoles) groups.splice(1, 0, 'Same role yes');
        view.replaceChildren(element('h2', experience ? 'Never Have I Ever results' : 'Curious Together results'));
        appendNextRoundActions(view, experience);
        window.scrollTo?.(0, 0);
        view.append(element('p', experience
            ? 'Past experiences are not consent or an indication of what anyone wants now. Respect a choice not to share, and only discuss what feels comfortable.'
            : 'Your answers are a starting point for conversation, not consent or an obligation. A “Not for me” is a boundary to respect; preferences can change.'));
        if (!experience) view.append(element('p', type === 'custom-v1'
            ? 'Questions with a Not for me appear in that group first, followed by those with a Maybe.'
            : 'Questions with a Not for me appear in that group first, followed by those with a Maybe. Same role yes means you both answered Yes to the same directional prompt, not necessarily complementary roles.'));
        const hasFantasy = ['sexual-v3', 'sexual-v4', 'sexual-v5', 'custom-v1'].includes(type);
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
                const prompt = experience ? experiencePrompt(questions[i], type) : questions[i].prompt;
                const formatAnswer = answer => {
                    const marked = !experience && answer !== answer.toUpperCase();
                    return `${answerLabels[answer.toUpperCase()]}${marked ? ' (Fantasy)' : ''}`;
                };
                section.append(element('p', `${prompt} — You: ${formatAnswer(own[i])}; partner: ${formatAnswer(partner[i])}`));
                if (experience) {
                    const followUps = experienceDiscussionPrompts(own[i], partner[i]);
                    if (followUps.length) {
                        const discussion = element('details', '', 'comparison-discussion');
                        discussion.append(element('summary', 'Discuss this'));
                        const followUpPrompt = element('p', followUps[0], 'comparison-discussion-prompt');
                        followUpPrompt.setAttribute('aria-live', 'polite');
                        discussion.append(followUpPrompt);
                        if (followUps.length > 1) {
                            let nextPrompt = 1;
                            discussion.append(button('Another prompt', () => {
                                followUpPrompt.textContent = followUps[nextPrompt];
                                nextPrompt = (nextPrompt + 1) % followUps.length;
                            }));
                        }
                        section.append(discussion);
                    }
                }
                if (!['sexual-v4', 'relationship-v2', 'experience-v2', 'sexual-v5', 'relationship-v3', 'experience-v3', 'experience-v4', 'custom-v1'].includes(type)) continue;
                const save = button('Save for a conversation', async () => {
                    save.disabled = true;
                    try {
                        const saved = room.child(`compareFirst/sessions/${sessionId}/savedQuestions/${questions[i].id}`);
                        const existing = (await saved.once('value')).val();
                        if (!existing) await saved.set(window.firebase.auth().currentUser.uid);
                        save.textContent = 'Saved for a conversation';
                    } catch (error) {
                        save.disabled = false;
                        report(error);
                    }
                });
                section.append(save);
            }
            view.append(section);
        }
        if (hasRoles) {
            const byId = new Map(questions.map((question, index) => [question.id, index]));
            const complementary = [];
            for (const [first, second] of currentRolePairs) {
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
        if (fromHistory === 'saved') view.append(button('Back to saved conversations', () => window.openSavedConversations()));
        else if (fromHistory) view.append(button('Back to history', () => window.openComparisonHistory()));
        if (['sexual-v4', 'relationship-v2', 'experience-v2', 'sexual-v5', 'relationship-v3', 'experience-v3', 'experience-v4', 'custom-v1'].includes(type)) {
            view.append(button('Saved conversations', () => window.openSavedConversations()));
            view.append(button('Comparison history', () => window.openComparisonHistory()));
        }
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
        let questions = questionsForType(await loadBank(), type);
        if (['sexual-v4', 'relationship-v2', 'experience-v2', 'sexual-v5', 'relationship-v3', 'experience-v3', 'experience-v4', 'custom-v1'].includes(type)) {
            const meta = (await sessionRoom.child(`compareFirst/history/${sessionId}`).once('value')).val();
            if (!meta || meta.type !== type) throw new Error('The saved question selection is invalid.');
            questions = questionsForMetadata(await loadBank(), meta);
        }
        if (!questions) throw new Error('The question set is not available.');
        const experience = ['experience', 'experience-v2', 'experience-v3', 'experience-v4'].includes(type);
        const supportsFantasy = ['sexual-v3', 'sexual-v4', 'sexual-v5', 'custom-v1'].includes(type);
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
                    results(view, questions, draft, partner, type, sessionId, fromHistory);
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
            view.replaceChildren(element('h2', experience ? 'Never Have I Ever' : `Curious Together · ${setName(type)}`));
            if (fromHistory && !storedAnswer) throw new Error('You have not completed this round.');
            if (storedAnswer) {
                view.append(element('p', 'You’re done · Waiting for your partner. Your answers stay private until both of you submit.'));
                const marker = sessionRoom.child(`compareFirst/sessions/${sessionId}/submitted/${uid}`);
                marker.once('value').then(snapshot => snapshot.val() === true ? null : marker.set(true)).catch(report);
                view.append(button('Back to home', showHomeView));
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
                        let markerError = null;
                        try {
                            await sessionRoom.child(`compareFirst/sessions/${sessionId}/submitted/${uid}`).set(true);
                        } catch (error) {
                            markerError = error;
                        }
                        window.refreshComparisonResume();
                        localStorage.removeItem(key);
                        if (supportsFantasy) localStorage.removeItem(fantasyKey);
                        view.replaceChildren(element('h2', 'Answers submitted'), element('p', 'Waiting for your partner to finish. Your answers remain private until both of you submit.'));
                        window.scrollTo?.(0, 0);
                        view.append(button('Back to home', showHomeView));
                        if (markerError) report(markerError);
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
                ? `Question ${draft.length + 1} of ${questions.length} · ${type === 'experience-v4' ? 'Before you and your current partner were together, had you ever…' : 'Have you ever…'}`
                : `Question ${draft.length + 1} of ${questions.length} · Would you be interested in trying this?`));
            const progress = element('progress');
            progress.max = questions.length;
            progress.value = draft.length;
            progress.setAttribute('aria-label', `${draft.length} of ${questions.length} questions answered`);
            view.append(progress);
            view.append(element('h3', questions[draft.length].prompt));
            view.append(element('p', experience
                ? type === 'experience-v4' ? 'Answer only about experiences before you and your current partner were together. You can choose not to share.'
                    : 'Answer about your past, with or without your current partner. You can choose not to share.'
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
            view.append(button('Leave and resume later', showHomeView));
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
            watchSubmitted(sessionId);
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
                watchSubmitted(snapshot.val());
                return;
            }
            const sessionId = snapshot.val();
            watchSubmitted(sessionId);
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
                const title = meta.type.startsWith('experience') ? 'Never Have I Ever' : `Curious Together · ${setName(meta.type)}`;
                const card = element('section', '', 'drawer-item');
                card.append(element('h3', title), element('p', `${new Date(meta.createdAt).toLocaleDateString()} · ${meta.length} questions`));
                if (meta.type.startsWith('experience')) card.append(element('p', meta.type === 'experience-v4'
                    ? 'Experiences before you and your current partner were together.'
                    : 'Earlier round: experiences could include your current partner.'));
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

    window.openSavedConversations = async () => {
        if (!window.roomRef || !isSeatedRoomMember()) {
            showToast('Connect to your room to view saved conversations.');
            return;
        }
        detach();
        room = window.roomRef;
        const savedRoom = room;
        const token = ++generation;
        showIncomingSession();
        const view = document.getElementById('compareFirstView');
        view.replaceChildren(element('h2', 'Saved conversations'), element('p', 'Loading saved questions…'));
        let initialSnapshot = true;
        currentListener = snapshot => {
            if (initialSnapshot) { initialSnapshot = false; watchSubmitted(snapshot.val()); return; }
            if (!snapshot.val()) return;
            watchSubmitted(snapshot.val());
            const nextToken = ++generation;
            showIncomingSession();
            renderSession(snapshot.val(), nextToken).catch(report);
        };
        savedRoom.child('compareFirst/current').on('value', currentListener, report);
        try {
            const uid = window.firebase.auth().currentUser.uid;
            const partnerUid = (await savedRoom.child(`members/${window.currentRoomRole === 'host' ? 'partner' : 'host'}`).once('value')).val();
            if (!partnerUid) throw new Error('Your partner is not a member of this room.');
            const entries = await completedEntries(savedRoom, uid, partnerUid);
            const data = await loadBank();
            const items = [];
            for (const { id, meta, own, partner } of entries) {
                const questions = questionsForMetadata(data, meta);
                const experience = meta.type.startsWith('experience');
                const validAnswers = experience ? /^[HNP]+$/ : meta.type.startsWith('sexual') || meta.type === 'custom-v1' ? /^[OMNomn]+$/ : /^[OMN]+$/;
                if (typeof own !== 'string' || typeof partner !== 'string' || own.length !== questions.length || partner.length !== questions.length
                    || !validAnswers.test(own) || !validAnswers.test(partner)) throw new Error('Saved answers do not match their original round.');
                const saved = (await savedRoom.child(`compareFirst/sessions/${id}/savedQuestions`).once('value')).val() || {};
                for (const [questionId, savedBy] of Object.entries(saved)) {
                    const index = questions.findIndex(q => q.id === questionId);
                    if (index < 0) throw new Error('A saved conversation does not match its original round.');
                    items.push({ id, meta, question: questions[index], savedBy, own: own[index], partner: partner[index] });
                }
            }
            if (token !== generation || room !== savedRoom) return;
            view.replaceChildren(element('h2', 'Saved conversations'));
            view.append(element('p', 'Saved questions are an invitation to talk, not consent or a change to either answer. Either partner can remove a question.'));
            if (!items.length) view.append(element('p', 'No conversations saved yet. Save a question from a completed result.'));
            for (const { id, meta, question, savedBy, own, partner } of items) {
                const card = element('section', '', 'drawer-item');
                const prompt = meta.type.startsWith('experience') ? experiencePrompt(question, meta.type) : question.prompt;
                const answerLabels = meta.type.startsWith('experience') ? experienceLabels : labels;
                const formatAnswer = answer => `${answerLabels[answer.toUpperCase()]}${answer !== answer.toUpperCase() ? ' (Fantasy)' : ''}`;
                card.append(element('h3', prompt), element('p', `You: ${formatAnswer(own)}; partner: ${formatAnswer(partner)}`),
                    element('p', `Saved by ${savedBy === uid ? 'you' : 'your partner'} · ${new Date(meta.createdAt).toLocaleDateString()}`));
                card.append(button('View original result', () => {
                    const reviewToken = ++generation;
                    renderSession(id, reviewToken, 'saved').catch(report);
                }));
                const remove = button('Remove from list', async () => {
                    remove.disabled = true;
                    try {
                        await savedRoom.child(`compareFirst/sessions/${id}/savedQuestions/${question.id}`).remove();
                        await window.openSavedConversations();
                    } catch (error) {
                        remove.disabled = false;
                        report(error);
                    }
                });
                card.append(remove);
                view.append(card);
            }
            view.append(button('Back to home', showHomeView));
        } catch (error) {
            if (token === generation && room === savedRoom) report(error);
        }
    };

    async function questionPool(type, mode, categories = null) {
        if (!['random', 'fresh', 'revisit'].includes(mode)) throw new Error('Choose a valid question selection.');
        if (categories !== null && (!Array.isArray(categories) || categories.some(category => !experienceCategories.some(([id]) => id === category)))) {
            throw new Error('Choose a valid question category.');
        }
        const data = await loadBank();
        const questions = (type === 'experience-v4' ? questionsForType(data, type) : data[bankTypeFor(type)]).filter(question => {
            if (retiredQuestions.has(question.id)) return false;
            if (categories === null) return true;
            const category = question.category || (question.id.startsWith('experience-lighthearted-') ? 'lighthearted' : 'sexual');
            return categories.includes(category);
        });
        if (mode === 'random') return questions;
        const uid = window.firebase.auth().currentUser.uid;
        const otherRole = window.currentRoomRole === 'host' ? 'partner' : 'host';
        const partnerUid = (await window.roomRef.child(`members/${otherRole}`).once('value')).val();
        if (!partnerUid) throw new Error('Your partner is not a member of this room.');
        const entries = await completedEntries(window.roomRef, uid, partnerUid);
        const seen = new Set();
        for (const { meta } of entries) {
            if (bankTypeFor(meta.type) === bankTypeFor(type)
                && (type !== 'experience-v4' || meta.type === 'experience-v4')) {
                questionsForMetadata(data, meta).forEach(question => seen.add(question.id));
            }
        }
        return questions.filter(question => mode === 'fresh' ? !seen.has(question.id) : seen.has(question.id));
    }

    async function startSession(type, title, start, lengthInput, modeInput, getCategories = () => null, propagateError = false) {
        if (start.starting) return;
        start.starting = true;
        start.disabled = true;
        try {
            const count = Number(lengthInput.value);
            const mode = modeInput.value;
            const max = type === 'sexual-v4' ? 140 : type === 'relationship-v2' ? 80 : 100;
            if (!Number.isInteger(count) || count < 1 || count > max) throw new Error(`Choose a whole number from 1 to ${max}.`);
            const categories = getCategories();
            if (categories && !categories.length) throw new Error('Choose at least one question category.');
            let pool = await questionPool(type, mode, categories);
            const availabilityError = () => `Only ${pool.length} ${mode === 'fresh' ? 'fresh ' : mode === 'revisit' ? 'previously played ' : ''}questions are available. Choose a shorter round or another selection.`;
            if (count > pool.length) throw new Error(availabilityError());
            if (!(await confirmRoomSwitch(title))) {
                return;
            }
            pool = await questionPool(type, mode, categories);
            if (count > pool.length) throw new Error(availabilityError());
            const sessionId = createCardRoundId();
            const sessionType = type === 'experience-v4' ? type
                : ({ 'sexual-v4': 'sexual-v5', 'relationship-v2': 'relationship-v3' })[type];
            await window.roomRef.child(`compareFirst/sessions/${sessionId}/type`).set(sessionType);
            const seed = Math.floor(Math.random() * 2147483646) + 1;
            const metadata = {
                type: sessionType, length: count, seed,
                createdAt: firebase.database.ServerValue.TIMESTAMP
            };
            if (sessionType !== type || type === 'experience-v4') metadata.selection = selectQuestions(pool, count, seed).map(question => question.id).join(',');
            await window.roomRef.child(`compareFirst/history/${sessionId}`).set(metadata);
            await window.roomRef.child('compareFirst/current').set(sessionId);
            await window.roomRef.child('gameMode').set('compare-first');
            if (!currentListener) window.attachOpennessComparison();
            return true;
        } catch (error) {
            if (propagateError) throw error;
            report(error);
        } finally {
            start.starting = false;
            if (start.refreshState) start.refreshState();
            else start.disabled = false;
        }
    }

    window.startSimpleComparison = (experience, settings) => {
        const type = experience ? 'experience-v4' : settings.questionSet;
        if (!experience && !['relationship-v2', 'sexual-v4'].includes(type)) {
            throw new Error('Choose a valid Curious Together question set.');
        }
        return startSession(type, experience ? 'Never Have I Ever' : 'Curious Together', {},
            { value: settings.count }, { value: 'fresh' },
            () => experience ? settings.categories : null, true);
    };

    function openCustomComparisonSetup() {
        const view = document.getElementById('compareFirstView');
        view.replaceChildren(element('h2', 'Custom prompts'));
        view.append(element('p', 'Write one prompt per line, up to 50 prompts and 200 characters each. Both partners will see every prompt when the round starts.'));
        view.append(element('p', 'Prompts and answers are stored in the room and accessible to Firebase administrators. Completed rounds remain in history until both partners approve deletion.'));
        view.append(element('p', 'Answers express interest, not consent or an obligation. Either partner can change their mind.'));
        const label = element('label', 'Your prompts', 'comparison-custom-prompts');
        const input = element('textarea');
        input.rows = 8;
        input.maxLength = 10000;
        input.placeholder = 'One prompt per line';
        label.append(input);
        const start = button('Start custom round', async () => {
            if (start.starting) return;
            start.starting = true;
            start.disabled = true;
            try {
                const prompts = input.value.split(/\r?\n/).map(prompt => prompt.trim()).filter(Boolean);
                if (!prompts.length || prompts.length > 50 || prompts.some(prompt => prompt.length > 200)
                    || prompts.join('\n').length > 10000) {
                    throw new Error('Enter 1 to 50 prompts, each no longer than 200 characters.');
                }
                if (new Set(prompts.map(prompt => prompt.toLowerCase())).size !== prompts.length) {
                    throw new Error('Remove duplicate prompts before starting.');
                }
                if (!window.roomRef || !isSeatedRoomMember() || !partnerConnected) throw new Error('Connect both partners in a room first.');
                if (!(await confirmRoomSwitch('Curious Together: Custom prompts'))) return;
                const sessionId = createCardRoundId();
                await window.roomRef.child(`compareFirst/sessions/${sessionId}/type`).set('custom-v1');
                await window.roomRef.child(`compareFirst/history/${sessionId}`).set({
                    type: 'custom-v1', length: prompts.length, seed: 1, prompts: prompts.join('\n'),
                    createdAt: firebase.database.ServerValue.TIMESTAMP
                });
                await window.roomRef.child('compareFirst/current').set(sessionId);
                await window.roomRef.child('gameMode').set('compare-first');
                if (!currentListener) window.attachOpennessComparison();
            } catch (error) {
                report(error);
            } finally {
                start.starting = false;
                start.disabled = false;
            }
        }, 'btn-primary');
        view.append(label, start, button('Back to Curious Together', () => window.openCompareFirstSetup()));
    }

    window.openCompareFirstSetup = (experience = false, initial = null) => {
        if (!window.roomRef || !isSeatedRoomMember() || !partnerConnected) {
            showToast(`Connect both partners in a room to play ${experience ? 'Never Have I Ever' : 'Curious Together'}.`);
            document.getElementById('appNavConnect')?.click();
            return;
        }
        generation += 1;
        clearTimeout(retryTimer);
        showView();
        const view = document.getElementById('compareFirstView');
        if (experience) {
            view.replaceChildren(element('h2', 'Never Have I Ever'));
            view.append(element('p', 'Explore experiences from before you and your current partner were together. Results appear after both of you submit; past experience is not consent.'));
            const categories = element('fieldset', '', 'round-builder-group');
            categories.append(element('legend', 'Question categories'));
            const categoryInputs = [];
            for (const [value, text] of experienceCategories) {
                const label = element('label');
                const input = element('input');
                input.type = 'checkbox';
                input.value = value;
                input.checked = initial?.categories ? initial.categories.includes(value) : value === 'lighthearted';
                input.disabled = Boolean(initial);
                label.append(input, element('span', text));
                categories.append(label);
                categoryInputs.push(input);
            }
            const getCategories = () => categoryInputs.filter(input => input.checked).map(input => input.value);
            view.append(categories);
            const length = lengthControl(view, 100);
            if (initial) length.value = String(initial.count);
            const mode = selectionControl(view, 'experience-v4', getCategories);
            categoryInputs.forEach(input => { input.onchange = () => mode.onchange(); });
            const start = button('Start Never Have I Ever', () => startSession('experience-v4', 'Never Have I Ever', start, length, mode, getCategories), 'btn-primary');
            setupSummary(view, length, mode, start, () => 'Never Have I Ever');
            view.append(start, button('Back to home', showHomeView));
            return;
        }
        view.replaceChildren(element('h2', 'Curious Together'));
        view.append(element('p', 'Choose one set. Each of you answers privately; results appear only when both have finished. You can change your mind at any time.'));
        const sets = [
            { type: 'relationship-v2', name: 'Life Together', max: 80, description: 'Dates, adventures, everyday moments, and shared experiences. No sexual questions.' },
            { type: 'sexual-v4', name: 'Bold & Intimate', max: 140, description: 'Direct questions about sex, fantasies, and boundaries.' }
        ];
        let selected = sets[0];
        const fieldset = element('fieldset', '', 'comparison-set-choices');
        fieldset.append(element('legend', 'Choose a question set'));
        const inputs = [];
        for (const choice of sets) {
            const label = element('label', '', 'comparison-set-card');
            const radio = element('input');
            radio.type = 'radio';
            radio.name = 'comparisonQuestionSet';
            radio.value = choice.type;
            radio.checked = choice === selected;
            radio.disabled = Boolean(initial);
            const text = element('span', '', 'comparison-set-card-text');
            text.append(element('strong', choice.name), element('span', choice.description));
            label.append(radio, text);
            fieldset.append(label);
            inputs.push({ radio, choice });
        }
        view.append(fieldset);
        const length = lengthControl(view, selected.max);
        const mode = selectionControl(view, () => selected.type);
        const start = button('Start Life Together', () => startSession(selected.type, `Curious Together: ${selected.name}`, start, length, mode), 'btn-primary');
        const updateSummary = setupSummary(view, length, mode, start, () => selected.name);
        for (const { radio, choice } of inputs) {
            radio.onchange = () => {
                if (!radio.checked) return;
                const wasFullLength = Number(length.value) === selected.max;
                selected = choice;
                length.max = String(choice.max);
                length.parentNode.children[0].textContent = `Number of questions (1–${choice.max})`;
                if (wasFullLength || Number(length.value) > choice.max) length.value = String(choice.max);
                updateSummary();
                return mode.onchange();
            };
        }
        if (initial) {
            const selectedInput = inputs.find(({ choice }) => choice.type === initial.questionSet);
            if (selectedInput) {
                selectedInput.radio.checked = true;
                selectedInput.radio.onchange();
            }
            length.value = String(initial.count);
            length.dispatchEvent(new Event('input', { bubbles: true }));
        }
        view.append(start, button('Create a custom prompt round', openCustomComparisonSetup), button('Back to home', showHomeView));
    };

    function lengthControl(view, max) {
        const label = element('label');
        label.append(element('span', `Number of questions (1–${max})`));
        const input = element('input');
        input.type = 'number';
        input.min = '1';
        input.max = String(max);
        input.step = '1';
        input.value = '20';
        label.append(input);
        const presets = element('div', '', 'comparison-length-presets');
        presets.setAttribute('aria-label', 'Quick round lengths');
        const presetButtons = [];
        const updatePresets = () => presetButtons.forEach(preset => preset.setAttribute('aria-pressed', String(preset.textContent === input.value)));
        for (const count of [10, 20, 40]) {
            const preset = button(String(count), () => {
                input.value = String(count);
                input.dispatchEvent(new Event('input', { bubbles: true }));
            });
            presetButtons.push(preset);
            presets.append(preset);
        }
        input.addEventListener('input', updatePresets);
        updatePresets();
        view.append(presets, label);
        return input;
    }

    function selectionControl(view, getType, getCategories = () => null) {
        const options = element('details', '', 'comparison-selection-options');
        options.append(element('summary', 'Question options'));
        const label = element('label', 'Question selection');
        const select = element('select');
        for (const [value, text] of [['random', 'Random mix'], ['fresh', 'Fresh questions'], ['revisit', 'Revisit questions']]) {
            const option = element('option', text);
            option.value = value;
            select.append(option);
        }
        select.value = 'fresh';
        const status = element('p', 'Checking available questions…');
        status.setAttribute('aria-live', 'polite');
        select.availableCount = null;
        let request = 0;
        select.onchange = async () => {
            const mode = select.value;
            const type = typeof getType === 'function' ? getType() : getType;
            const categories = getCategories();
            const current = ++request;
            select.availableCount = null;
            select.onAvailabilityChange?.();
            if (categories && !categories.length) {
                select.availableCount = 0;
                status.textContent = 'Choose at least one question category.';
                select.onAvailabilityChange?.();
                return;
            }
            status.textContent = 'Checking available questions…';
            try {
                const pool = await questionPool(type, mode, categories);
                if (current === request) {
                    select.availableCount = pool.length;
                    status.textContent = mode === 'random' ? `${pool.length} questions available in the selected categories.`
                        : `${pool.length} questions available. Deleted results and older rounds without history are not counted.${type === 'experience-v4' ? ' Earlier Never Have I Ever rounds had a different timeframe and are not counted.' : ''}`;
                    select.onAvailabilityChange?.();
                }
            } catch (error) {
                if (current !== request) return;
                report(error);
                status.textContent = 'Could not check availability.';
                select.onAvailabilityChange?.();
            }
        };
        label.append(select);
        options.append(label);
        view.append(options, status);
        select.onchange();
        return select;
    }

    function setupSummary(view, length, mode, start, getName) {
        const summary = element('p', '', 'comparison-setup-summary');
        summary.setAttribute('aria-live', 'polite');
        const update = () => {
            const names = { fresh: 'fresh questions', random: 'random questions', revisit: 'previously played questions' };
            start.textContent = `Start ${getName()}`;
            const count = Number(length.value);
            const available = mode.availableCount;
            const valid = Number.isInteger(count) && count >= 1 && count <= Number(length.max);
            start.disabled = Boolean(start.starting) || !valid || available === null || count > available;
            summary.textContent = available === null ? 'Checking question availability…'
                : !valid ? `Choose a whole number from 1 to ${length.max}.`
                    : count > available ? `Only ${available} questions are available. Choose a shorter round or another option.`
                        : `${count} ${names[mode.value]} · Both partners play privately`;
        };
        length.addEventListener('input', update);
        mode.addEventListener('change', update);
        mode.onAvailabilityChange = update;
        start.refreshState = update;
        view.append(summary);
        update();
        return update;
    }
})();
