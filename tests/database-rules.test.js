const fs = require('node:fs');
const {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment
} = require('@firebase/rules-unit-testing');
const { get, ref, remove, runTransaction, serverTimestamp, set, update } = require('firebase/database');

const roomCode = 'abcdefghijklmnopqrstuv';
const joinRoomCode = 'bcdefghijklmnopqrstuvw';
const sharedDeckPath = `rooms/${roomCode}/sharedDeck`;

async function seedRoom(environment) {
    await environment.withSecurityRulesDisabled(async context => {
        const database = context.database();
        await set(ref(database, `rooms/${roomCode}/members/host`), 'host-uid');
        await set(ref(database, `rooms/${roomCode}/members/partner`), 'partner-uid');
        await set(ref(database, `${sharedDeckPath}/host-card`), {
            addedBy: 'host-uid',
            card: { id: 'host-card', prompt: 'A host card' }
        });
    });
}

async function main() {
    const environment = await initializeTestEnvironment({
        projectId: 'demo-closer-rules',
        database: {
            rules: fs.readFileSync('database.rules.json', 'utf8')
        }
    });
    try {
        await seedRoom(environment);
        const host = environment.authenticatedContext('host-uid').database();
        const partner = environment.authenticatedContext('partner-uid').database();
        const outsider = environment.authenticatedContext('outsider-uid').database();

        const hostIdentity = `rooms/${roomCode}/playerNames/host`;
        const partnerIdentity = `rooms/${roomCode}/playerNames/partner`;
        await assertSucceeds(set(ref(host, hostIdentity), { name: 'Host', icon: '❤️', gender: 'female' }));
        await assertSucceeds(set(ref(partner, partnerIdentity), { name: 'Partner', icon: '⭐', gender: 'male' }));
        await assertFails(set(ref(host, hostIdentity), { name: 'Host', icon: '❤️', gender: 'other' }));
        await assertSucceeds(set(ref(host, hostIdentity), { name: 'Host', icon: '❤️' }));

        const comparison = `rooms/${roomCode}/compareFirst`;
        for (const [type, max, valid, invalid] of [
            ['relationship-v2', 80, 'OMN', 'oMN'],
            ['sexual-v4', 140, 'oMn', 'oMX'],
            ['experience-v2', 100, 'HNP', 'HNO'],
            ['relationship-v3', 80, 'OMN', 'oMN'],
            ['sexual-v5', 140, 'oMn', 'oMX'],
            ['experience-v3', 100, 'HNP', 'HNO'],
            ['experience-v4', 100, 'HNP', 'HNO'],
            ['custom-v1', 50, 'oMn', 'oMX']
        ]) {
            const id = `custom-${type}`;
            const session = `${comparison}/sessions/${id}`;
            const history = `${comparison}/history/${id}`;
            await assertSucceeds(set(ref(host, `${session}/type`), type));
            await assertFails(set(ref(host, `${comparison}/current`), id));
            const metadata = { type, length: 3, seed: 123, createdAt: serverTimestamp(),
                ...(['relationship-v3', 'sexual-v5', 'experience-v3', 'experience-v4'].includes(type) ? { selection: 'question-1,question-2,question-3' } : {}),
                ...(type === 'custom-v1' ? { prompts: 'First prompt\nSecond prompt\nThird prompt' } : {}) };
            await assertFails(set(ref(outsider, history), metadata));
            await assertFails(set(ref(host, history), { ...metadata, length: max + 1 }));
            await assertFails(set(ref(host, history), { ...metadata, length: 1.5 }));
            await assertFails(set(ref(host, history), { ...metadata, seed: 0 }));
            if (type === 'experience-v4') {
                const { selection, ...withoutSelection } = metadata;
                await assertFails(set(ref(host, history), withoutSelection));
            }
            if (type === 'custom-v1') {
                const { prompts, ...withoutPrompts } = metadata;
                await assertFails(set(ref(host, history), withoutPrompts));
                await assertFails(set(ref(host, history), { ...metadata, prompts: 'x'.repeat(10001) }));
            }
            await assertFails(set(ref(host, history), { ...metadata, selection: 'bad/path' }));
            await assertSucceeds(set(ref(host, history), metadata));
            await assertFails(set(ref(host, `${history}/length`), 2));
            await assertFails(remove(ref(host, history)));
            await assertFails(get(ref(outsider, `${comparison}/history`)));
            await assertSucceeds(set(ref(host, `${comparison}/current`), id));
            await assertSucceeds(set(ref(host, `rooms/${roomCode}/gameMode`), 'compare-first'));
            await assertFails(set(ref(host, `${session}/answers/host-uid`), valid.slice(0, 2)));
            await assertFails(set(ref(host, `${session}/answers/host-uid`), invalid));
            await assertFails(set(ref(host, `${session}/submitted/host-uid`), true));
            await assertFails(set(ref(host, `${session}/savedQuestions/question-1`), 'host-uid'));
            await assertSucceeds(set(ref(host, `${session}/answers/host-uid`), valid));
            await assertSucceeds(set(ref(host, `${session}/submitted/host-uid`), true));
            await assertSucceeds(get(ref(partner, `${session}/submitted`)));
            await assertFails(get(ref(outsider, `${session}/submitted`)));
            await assertFails(set(ref(partner, `${session}/submitted/host-uid`), true));
            await assertFails(remove(ref(host, `${session}/submitted/host-uid`)));
            await assertFails(get(ref(partner, `${session}/answers/host-uid`)));
            await assertFails(set(ref(host, `${session}/deleteVotes/host-uid`), true));
            await assertFails(remove(ref(host, session)));
            await assertSucceeds(set(ref(partner, `${session}/answers/partner-uid`), valid));
            await assertSucceeds(set(ref(host, `${session}/savedQuestions/question-1`), 'host-uid'));
            await assertFails(set(ref(partner, `${session}/savedQuestions/question-2`), 'host-uid'));
            await assertFails(get(ref(outsider, `${session}/savedQuestions`)));
            await assertSucceeds(get(ref(partner, `${session}/savedQuestions`)));
            await assertSucceeds(remove(ref(partner, `${session}/savedQuestions/question-1`)));
            await assertSucceeds(set(ref(partner, `${session}/savedQuestions/question-1`), 'partner-uid'));
            await assertSucceeds(get(ref(host, `${session}/answers/partner-uid`)));
            await assertFails(get(ref(outsider, `${session}/answers/partner-uid`)));
            await assertFails(get(ref(host, `${comparison}/sessions`)));
            await assertFails(set(ref(host, `${session}/deleteVotes/partner-uid`), true));
            await assertFails(set(ref(outsider, `${session}/deleteVotes/outsider-uid`), true));
            await assertSucceeds(set(ref(host, `${session}/deleteVotes/host-uid`), true));
            await assertFails(remove(ref(host, session)));
            await assertSucceeds(set(ref(partner, `${session}/deleteVotes/partner-uid`), true));
            await assertFails(remove(ref(outsider, session)));
            await assertSucceeds(remove(ref(host, session)));
            await assertFails(get(ref(host, `${session}/savedQuestions`)));
            await assertSucceeds(remove(ref(host, history)));
        }
        await assertSucceeds(set(ref(host, `${comparison}/sessions/selected/type`), 'relationship-v3'));
        await assertFails(set(ref(host, `${comparison}/history/selected`), {
            type: 'relationship-v3', length: 2, seed: 123, createdAt: serverTimestamp()
        }));
        await assertSucceeds(set(ref(host, `${comparison}/history/selected`), {
            type: 'relationship-v3', length: 2, seed: 123, selection: 'relationship-1,relationship-2', createdAt: serverTimestamp()
        }));
        await assertFails(set(ref(host, `${comparison}/history/selected/selection`), 'relationship-3,relationship-4'));
        const comparisonAnswers = `${comparison}/sessions/test-session/answers`;
        await assertSucceeds(set(ref(host, `${comparison}/sessions/test-session/type`), 'sexual'));
        await assertFails(set(ref(partner, `${comparison}/sessions/test-session/type`), 'relationship'));
        await assertFails(set(ref(outsider, `${comparison}/sessions/other/type`), 'sexual'));
        await assertSucceeds(set(ref(host, `${comparison}/current`), 'test-session'));
        await assertSucceeds(set(ref(host, `rooms/${roomCode}/gameMode`), 'compare-first'));
        await assertFails(set(ref(host, `${comparisonAnswers}/host-uid`), 'O'.repeat(80)));
        await assertFails(set(ref(host, `${comparisonAnswers}/host-uid`), 'O'.repeat(139)));
        await assertFails(set(ref(host, `${comparisonAnswers}/host-uid`), 'O'.repeat(141)));
        await assertFails(set(ref(host, `${comparisonAnswers}/host-uid`), 'O'.repeat(139) + 'X'));
        await assertFails(set(ref(partner, `${comparisonAnswers}/host-uid`), 'O'.repeat(140)));
        await assertSucceeds(set(ref(host, `${comparisonAnswers}/host-uid`), 'O'.repeat(140)));
        await assertFails(get(ref(partner, `${comparisonAnswers}/host-uid`)));
        await assertFails(get(ref(outsider, `${comparisonAnswers}/host-uid`)));
        await assertFails(set(ref(host, `${comparisonAnswers}/host-uid`), 'N'.repeat(140)));
        await assertSucceeds(set(ref(partner, `${comparisonAnswers}/partner-uid`), 'M'.repeat(140)));
        await assertSucceeds(get(ref(host, `${comparisonAnswers}/partner-uid`)));
        await assertSucceeds(get(ref(partner, `${comparisonAnswers}/host-uid`)));
        await assertFails(get(ref(outsider, `${comparisonAnswers}/partner-uid`)));
        await assertFails(remove(ref(host, `${comparisonAnswers}/host-uid`)));
        await assertFails(set(ref(host, `${comparison}/current`), 'missing-session'));
        const relationshipAnswers = `${comparison}/sessions/relationship-session/answers`;
        await assertSucceeds(set(ref(host, `${comparison}/sessions/relationship-session/type`), 'relationship'));
        await assertSucceeds(set(ref(host, `${comparison}/current`), 'relationship-session'));
        await assertFails(set(ref(host, `${relationshipAnswers}/host-uid`), 'O'.repeat(140)));
        await assertFails(set(ref(host, `${relationshipAnswers}/host-uid`), 'O'.repeat(79)));
        await assertFails(set(ref(host, `${relationshipAnswers}/host-uid`), 'O'.repeat(81)));
        await assertFails(set(ref(host, `${relationshipAnswers}/host-uid`), 'O'.repeat(79) + 'X'));
        await assertSucceeds(set(ref(host, `${relationshipAnswers}/host-uid`), 'O'.repeat(80)));
        await assertFails(get(ref(partner, `${relationshipAnswers}/host-uid`)));
        await assertFails(get(ref(outsider, `${relationshipAnswers}/host-uid`)));
        await assertSucceeds(set(ref(partner, `${relationshipAnswers}/partner-uid`), 'N'.repeat(80)));
        await assertSucceeds(get(ref(partner, `${relationshipAnswers}/host-uid`)));
        await assertSucceeds(get(ref(host, `${relationshipAnswers}/partner-uid`)));
        const experienceAnswers = `${comparison}/sessions/experience-session/answers`;
        await assertSucceeds(set(ref(host, `${comparison}/sessions/experience-session/type`), 'experience'));
        await assertSucceeds(set(ref(host, `${comparison}/current`), 'experience-session'));
        await assertFails(set(ref(host, `${experienceAnswers}/host-uid`), 'H'.repeat(99)));
        await assertFails(set(ref(host, `${experienceAnswers}/host-uid`), 'H'.repeat(101)));
        await assertFails(set(ref(host, `${experienceAnswers}/host-uid`), 'H'.repeat(99) + 'O'));
        await assertFails(set(ref(host, `${experienceAnswers}/host-uid`), 'O'.repeat(100)));
        await assertFails(set(ref(partner, `${experienceAnswers}/host-uid`), 'H'.repeat(100)));
        await assertSucceeds(set(ref(host, `${experienceAnswers}/host-uid`), 'H'.repeat(99) + 'P'));
        await assertFails(get(ref(partner, `${experienceAnswers}/host-uid`)));
        await assertFails(get(ref(outsider, `${experienceAnswers}/host-uid`)));
        await assertFails(set(ref(host, `${experienceAnswers}/host-uid`), 'N'.repeat(100)));
        await assertSucceeds(set(ref(partner, `${experienceAnswers}/partner-uid`), 'N'.repeat(100)));
        await assertSucceeds(get(ref(host, `${experienceAnswers}/partner-uid`)));
        await assertSucceeds(get(ref(partner, `${experienceAnswers}/host-uid`)));
        await assertFails(remove(ref(host, `${experienceAnswers}/host-uid`)));
        const revisedAnswers = `${comparison}/sessions/revised-session/answers`;
        await assertSucceeds(set(ref(host, `${comparison}/sessions/revised-session/type`), 'sexual-v2'));
        await assertFails(set(ref(host, `${comparison}/sessions/revised-session/type`), 'sexual'));
        await assertSucceeds(set(ref(host, `${comparison}/current`), 'revised-session'));
        await assertFails(set(ref(host, `${revisedAnswers}/host-uid`), 'O'.repeat(139)));
        await assertFails(set(ref(host, `${revisedAnswers}/host-uid`), 'O'.repeat(141)));
        await assertFails(set(ref(host, `${revisedAnswers}/host-uid`), 'H'.repeat(140)));
        await assertFails(set(ref(host, `${revisedAnswers}/host-uid`), 'o'.repeat(140)));
        await assertSucceeds(set(ref(host, `${revisedAnswers}/host-uid`), 'O'.repeat(140)));
        await assertFails(get(ref(partner, `${revisedAnswers}/host-uid`)));
        await assertSucceeds(set(ref(partner, `${revisedAnswers}/partner-uid`), 'N'.repeat(140)));
        await assertSucceeds(get(ref(host, `${revisedAnswers}/partner-uid`)));
        await assertSucceeds(get(ref(partner, `${revisedAnswers}/host-uid`)));
        const fantasyAnswers = `${comparison}/sessions/fantasy-session/answers`;
        await assertSucceeds(set(ref(host, `${comparison}/sessions/fantasy-session/type`), 'sexual-v3'));
        await assertSucceeds(set(ref(host, `${comparison}/current`), 'fantasy-session'));
        await assertFails(set(ref(host, `${fantasyAnswers}/host-uid`), 'o'.repeat(139)));
        await assertFails(set(ref(host, `${fantasyAnswers}/host-uid`), 'o'.repeat(141)));
        await assertFails(set(ref(host, `${fantasyAnswers}/host-uid`), 'o'.repeat(139) + 'x'));
        await assertFails(set(ref(partner, `${fantasyAnswers}/host-uid`), 'n'.repeat(140)));
        await assertSucceeds(set(ref(host, `${fantasyAnswers}/host-uid`), 'oMn'.repeat(46) + 'ON'));
        await assertFails(get(ref(partner, `${fantasyAnswers}/host-uid`)));
        await assertFails(get(ref(outsider, `${fantasyAnswers}/host-uid`)));
        await assertFails(set(ref(host, `${fantasyAnswers}/host-uid`), 'N'.repeat(140)));
        await assertSucceeds(set(ref(partner, `${fantasyAnswers}/partner-uid`), 'm'.repeat(140)));
        await assertSucceeds(get(ref(host, `${fantasyAnswers}/partner-uid`)));
        await assertSucceeds(get(ref(partner, `${fantasyAnswers}/host-uid`)));
        await assertFails(remove(ref(host, `${fantasyAnswers}/host-uid`)));
        await assertSucceeds(set(ref(host, `rooms/${roomCode}/gameMode`), 'conversation'));

        const activeCardPath = `rooms/${roomCode}/activeCard`;
        const sharedCard = { id: 'question-1', module: 'closer', roundId: 'round-1', sharedRoundStartedAt: Date.now() };
        await assertSucceeds(set(ref(host, activeCardPath), sharedCard));
        await assertSucceeds(get(ref(partner, activeCardPath)));
        await assertSucceeds(set(ref(partner, activeCardPath), { ...sharedCard, id: 'partner-card', startedBy: 'partner-uid' }));
        await assertFails(set(ref(partner, activeCardPath), { ...sharedCard, id: 'spoofed', startedBy: 'host-uid' }));
        await assertSucceeds(set(ref(host, activeCardPath), sharedCard));
        await assertFails(set(ref(outsider, activeCardPath), sharedCard));

        await assertSucceeds(get(ref(host, sharedDeckPath)));
        await assertSucceeds(get(ref(partner, sharedDeckPath)));
        await assertFails(get(ref(outsider, sharedDeckPath)));

        const validQuestionIds = Object.fromEntries(
            Array.from({ length: 100 }, (_, index) => [String(index), `question-${index}`])
        );
        await assertSucceeds(set(ref(host, `rooms/${roomCode}/guessMe/questionIds`), validQuestionIds));
        await assertFails(set(ref(host, `rooms/${roomCode}/guessMe/questionIds`), {
            ...validQuestionIds,
            100: 'question-100'
        }));

        await assertSucceeds(set(ref(host, `rooms/${roomCode}/gameMode`), 'guess-me'));
        await assertSucceeds(set(ref(host, `rooms/${roomCode}/guessMe/length`), 100));
        await assertFails(set(ref(host, `rooms/${roomCode}/guessMe/length`), 101));
        await assertSucceeds(set(ref(host, `rooms/${roomCode}/guessMe/currentIndex`), 99));
        await assertFails(set(ref(host, `rooms/${roomCode}/guessMe/currentIndex`), 100));
        await assertSucceeds(set(ref(host, `rooms/${roomCode}/guessMe/status`), 'lobby'));
        await assertSucceeds(set(ref(host, `rooms/${roomCode}/guessMe/status`), 'playing'));
        await assertSucceeds(set(ref(host, `rooms/${roomCode}/guessMe/status`), 'complete'));
        await assertSucceeds(set(ref(host, `rooms/${roomCode}/guessMe/replayVotes/host`), 'yes'));
        await assertFails(set(ref(host, `rooms/${roomCode}/guessMe/replayVotes/partner`), 'yes'));
        await assertSucceeds(set(ref(partner, `rooms/${roomCode}/guessMe/replayVotes/partner`), 'no'));
        await assertFails(set(ref(partner, `rooms/${roomCode}/guessMe/replayVotes/host`), 'no'));
        await assertSucceeds(remove(ref(host, `rooms/${roomCode}/guessMe/replayVotes/partner`)));
        await assertSucceeds(set(ref(host, `rooms/${roomCode}/guessMe/status`), 'lobby'));
        await assertSucceeds(set(ref(host, `rooms/${roomCode}/guessMe/status`), 'playing'));
        await assertSucceeds(set(ref(host, `rooms/${roomCode}/guessMe/status`), 'paused'));
        await assertSucceeds(set(ref(host, `rooms/${roomCode}/guessMe/status`), 'playing'));
        await assertSucceeds(set(ref(partner, `rooms/${roomCode}/guessMe/status`), 'paused'));
        await assertSucceeds(set(ref(partner, `rooms/${roomCode}/guessMe/status`), 'playing'));
        await assertSucceeds(set(ref(partner, `rooms/${roomCode}/guessMe/status`), 'ended'));
        await assertFails(set(ref(partner, `rooms/${roomCode}/guessMe/status`), 'playing'));
        await assertFails(set(ref(outsider, `rooms/${roomCode}/guessMe/status`), 'paused'));
        await assertFails(set(ref(host, `rooms/${roomCode}/guessMe/status`), 'playing'));
        await assertSucceeds(set(ref(host, `rooms/${roomCode}/guessMe/predictorUid`), 'partner-uid'));
        await assertFails(set(ref(partner, `rooms/${roomCode}/guessMe/predictorUid`), 'host-uid'));
        await assertSucceeds(set(ref(host, `rooms/${roomCode}/guessMe/scores/partner`), 1));
        await assertFails(set(ref(partner, `rooms/${roomCode}/guessMe/scores/partner`), 2));

        const hostForJoin = environment.authenticatedContext('joining-host').database();
        const partnerForJoin = environment.authenticatedContext('joining-partner').database();
        await assertSucceeds(set(ref(hostForJoin, `rooms/${joinRoomCode}/members/host`), 'joining-host'));
        await assertSucceeds(update(ref(hostForJoin, `rooms/${joinRoomCode}`), {
            adultRoom: false,
            afterHoursRequested: false
        }));
        await assertSucceeds(set(ref(hostForJoin, `rooms/${joinRoomCode}/gameMode`), 'guess-me'));
        await assertSucceeds(set(ref(partnerForJoin, `rooms/${joinRoomCode}/joinRequests/joining-partner`), {
            requesterUid: 'joining-partner',
            status: 'pending',
            requestedAt: Date.now()
        }));
        await assertSucceeds(runTransaction(
            ref(hostForJoin, `rooms/${joinRoomCode}/members/partner`),
            currentUid => currentUid === null ? 'joining-partner' : undefined
        ));
        await assertSucceeds(update(
            ref(hostForJoin, `rooms/${joinRoomCode}/joinRequests/joining-partner`),
            { status: 'approved', resolvedAt: Date.now() }
        ));
        await assertSucceeds(get(ref(partnerForJoin, `rooms/${joinRoomCode}/gameMode`)));
        await assertSucceeds(set(ref(partnerForJoin, `rooms/${joinRoomCode}/guessMe/partnerReady`), true));
        await assertSucceeds(get(ref(hostForJoin, `rooms/${joinRoomCode}/joinRequests/joining-partner`)));
        await assertSucceeds(set(ref(hostForJoin, `rooms/${joinRoomCode}/guessMe/status`), 'lobby'));
        const automaticStart = {
            'guessMe/questionIds': ['ygm-001'],
            'guessMe/length': 1,
            'guessMe/currentIndex': 0,
            'guessMe/question': { id: 'ygm-001', prompt: 'Question?', options: ['A', 'B', 'C', 'D'], category: 'test' },
            'guessMe/answererUid': 'joining-host',
            'guessMe/predictorUid': 'joining-partner',
            'guessMe/answer': null,
            'guessMe/guess': null,
            'guessMe/submissionStatus/answerSubmitted': false,
            'guessMe/submissionStatus/guessSubmitted': false,
            'guessMe/submissionStatus/resolved': false,
            'guessMe/submissionStatus/scored': false,
            'guessMe/status': 'playing'
        };
        await assertFails(update(ref(partnerForJoin, `rooms/${joinRoomCode}`), automaticStart));
        await assertSucceeds(update(ref(hostForJoin, `rooms/${joinRoomCode}`), automaticStart));

        const adultBase = 'rooms/defghijklmnopqrstuvwxy';
        const adultHost = environment.authenticatedContext('adult-host').database();
        const adultGuest = environment.authenticatedContext('adult-guest').database();
        await assertSucceeds(set(ref(adultHost, `${adultBase}/members/host`), 'adult-host'));
        await assertFails(set(ref(adultGuest, `${adultBase}/adultRoom`), true));
        await assertFails(set(ref(adultHost, `${adultBase}/afterHoursRequested`), true));
        await assertSucceeds(update(ref(adultHost, adultBase), { adultRoom: true, afterHoursRequested: true }));
        await assertFails(set(ref(adultGuest, `${adultBase}/afterHoursRequested`), true));
        await assertSucceeds(set(ref(adultHost, `${adultBase}/afterHoursRequested`), true));
        await assertSucceeds(get(ref(adultGuest, `${adultBase}/afterHoursRequested`)));
        await assertSucceeds(get(ref(adultGuest, `${adultBase}/adultRoom`)));
        const adultRequest = { requesterUid: 'adult-guest', status: 'pending', requestedAt: Date.now() };
        await assertSucceeds(set(ref(adultGuest, `${adultBase}/joinRequests/adult-guest`), adultRequest));
        await assertFails(set(ref(adultHost, `${adultBase}/members/partner`), 'adult-guest'));
        await assertFails(update(ref(adultHost, `${adultBase}/joinRequests/adult-guest`), { status: 'approved', ageConfirmed: true }));
        await assertSucceeds(update(ref(adultHost, `${adultBase}/joinRequests/adult-guest`), { status: 'denied', resolvedAt: Date.now() }));
        await assertSucceeds(set(ref(adultGuest, `${adultBase}/joinRequests/adult-guest`), { ...adultRequest, ageConfirmed: true }));
        await assertSucceeds(set(ref(adultHost, `${adultBase}/members/partner`), 'adult-guest'));
        await assertFails(set(ref(adultHost, `${adultBase}/adultRoom`), false));
        await assertFails(set(ref(adultHost, `${adultBase}/afterHoursRequested`), false));

        const inviteRoom = 'cdefghijklmnopqrstuvwx';
        const inviteHost = environment.authenticatedContext('invite-host').database();
        const guestA = environment.authenticatedContext('invite-guest-a').database();
        const guestB = environment.authenticatedContext('invite-guest-b').database();
        const base = `rooms/${inviteRoom}`;
        const token = 'tokentokentokentoken1234';
        const joinWithToken = (db, uid, inviteToken) => update(ref(db, base), {
            [`joinRequests/${uid}`]: { requesterUid: uid, status: 'pending', requestedAt: Date.now(), name: 'Alex', icon: '⭐', inviteToken },
            'invite/claimedBy': uid
        });
        await assertSucceeds(set(ref(inviteHost, `${base}/members/host`), 'invite-host'));
        await assertSucceeds(set(ref(inviteHost, `${base}/invite`), { token, expiresAt: Date.now() + 60000 }));
        await assertFails(get(ref(guestA, `${base}/invite/token`)));
        await assertSucceeds(get(ref(guestA, `${base}/invite/expiresAt`)));
        await assertFails(joinWithToken(guestA, 'invite-guest-a', 'wrongtokenwrongtoken1234'));
        await assertSucceeds(joinWithToken(guestA, 'invite-guest-a', token));
        await assertFails(joinWithToken(guestB, 'invite-guest-b', token));
        await assertSucceeds(set(ref(inviteHost, `${base}/invite`), { token: 'newtokennewtokennew5678', expiresAt: Date.now() + 60000 }));
        await assertSucceeds(joinWithToken(guestB, 'invite-guest-b', 'newtokennewtokennew5678'));
        await assertSucceeds(set(ref(inviteHost, `${base}/invite`), { token: 'expiredexpiredexpired12', expiresAt: Date.now() - 1000 }));
        const guestC = environment.authenticatedContext('invite-guest-c').database();
        await assertFails(joinWithToken(guestC, 'invite-guest-c', 'expiredexpiredexpired12'));
        await assertFails(set(ref(guestC, `${base}/invite`), { token: 'stolenstolenstolen1234', expiresAt: Date.now() + 60000 }));
        // The plain room code without a token still works and still waits for host approval.
        await assertSucceeds(set(ref(guestC, `${base}/joinRequests/invite-guest-c`), { requesterUid: 'invite-guest-c', status: 'pending', requestedAt: Date.now() }));

        const consentPath = `rooms/${roomCode}/explicitConsent`;
        await assertSucceeds(set(ref(host, `${consentPath}/host`), true));
        await assertSucceeds(set(ref(partner, `${consentPath}/partner`), true));
        await assertFails(set(ref(host, `${consentPath}/partner`), true));
        await assertFails(set(ref(partner, `${consentPath}/host`), false));
        await assertFails(set(ref(outsider, `${consentPath}/host`), true));
        await assertFails(set(ref(host, `${consentPath}/host`), 'yes'));
        await assertSucceeds(get(ref(partner, consentPath)));
        await assertFails(get(ref(outsider, consentPath)));
        await assertSucceeds(set(ref(host, activeCardPath), { id: 'explicit-1', module: 'explicit', roundId: 'r2', sharedRoundStartedAt: Date.now() }));

        const switchPath = `rooms/${roomCode}/switchRequest`;
        await assertSucceeds(set(ref(host, switchPath), { by: 'host-uid', label: 'Spark pack', at: Date.now() }));
        await assertFails(set(ref(partner, switchPath), { by: 'host-uid', label: 'Spark pack', at: Date.now(), status: 'approved', extra: 1 }));
        await assertSucceeds(update(ref(partner, switchPath), { status: 'approved' }));
        await assertFails(update(ref(partner, switchPath), { label: 'Changed' }));
        await assertFails(set(ref(outsider, switchPath), null));
        await assertSucceeds(remove(ref(host, switchPath)));
        await assertFails(set(ref(partner, switchPath), { by: 'host-uid', label: 'Spoof', at: Date.now() }));
        await assertSucceeds(set(ref(partner, switchPath), { by: 'partner-uid', label: 'Heat pack', at: Date.now() }));
        await assertSucceeds(update(ref(host, switchPath), { status: 'declined' }));
        await assertSucceeds(remove(ref(partner, switchPath)));
        const consentRequest = { by: 'host-uid', label: 'After Hours consent', at: Date.now() };
        const consentClaim = await assertSucceeds(runTransaction(ref(host, switchPath),
            current => current === null ? consentRequest : undefined));
        if (!consentClaim.committed) throw new Error('After Hours consent request was not created');
        const consentResponse = await assertSucceeds(runTransaction(ref(partner, switchPath), current =>
            current === null ? null : current.by === consentRequest.by && current.at === consentRequest.at
                ? { ...current, status: 'approved' } : undefined));
        if (!consentResponse.committed || consentResponse.snapshot.val()?.status !== 'approved') {
            throw new Error('After Hours consent request was not approved');
        }
        await assertSucceeds(remove(ref(host, switchPath)));

        const lockPath = `rooms/${roomCode}/roundStart`;
        await assertSucceeds(set(ref(host, lockPath), { by: 'host-uid', at: Date.now() }));
        await assertFails(set(ref(partner, lockPath), { by: 'partner-uid', at: Date.now() }));
        await assertFails(set(ref(outsider, lockPath), { by: 'host-uid', at: Date.now() }));
        await assertSucceeds(get(ref(partner, lockPath)));
        await assertSucceeds(remove(ref(host, lockPath)));
        await assertFails(set(ref(host, lockPath), { by: 'partner-uid', at: Date.now() }));
        await assertSucceeds(set(ref(partner, lockPath), { by: 'partner-uid', at: Date.now() }));
        await assertSucceeds(remove(ref(partner, lockPath)));
        await assertSucceeds(set(ref(host, lockPath), { by: 'host-uid', at: Date.now() - 60000 }));
        await assertSucceeds(set(ref(partner, lockPath), { by: 'partner-uid', at: Date.now() }));
        await assertSucceeds(remove(ref(partner, lockPath)));

        const scoreTransaction = await runTransaction(
            ref(host, `rooms/${roomCode}/guessMe/scores/partner`),
            score => (Number(score) || 0) + 1
        );
        if (!scoreTransaction.committed || scoreTransaction.snapshot.val() !== 2) {
            throw new Error('You Get Me host score transaction did not commit');
        }

        await assertSucceeds(set(ref(host, `${sharedDeckPath}/host-new`), {
            addedBy: 'host-uid',
            card: { id: 'host-new', prompt: 'Host can add' }
        }));
        await assertSucceeds(set(ref(partner, `${sharedDeckPath}/partner-new`), {
            addedBy: 'partner-uid',
            card: { id: 'partner-new', prompt: 'Partner can add' }
        }));
        await assertFails(set(ref(partner, `${sharedDeckPath}/host-card`), {
            addedBy: 'partner-uid',
            card: { id: 'host-card', prompt: 'Partner cannot replace host card' }
        }));
        await assertFails(remove(ref(host, `${sharedDeckPath}/partner-new`)));
        await assertSucceeds(remove(ref(partner, `${sharedDeckPath}/partner-new`)));

        await assertSucceeds(set(ref(host, `rooms/${roomCode}/guessMe/status`), 'lobby'));
        await assertFails(set(ref(partner, `rooms/${roomCode}/guessMe/status`), 'lobby'));
        await assertSucceeds(set(ref(partner, `rooms/${roomCode}/gameMode`), 'conversation'));

        const reqPath = `rooms/${roomCode}/guessMeRequest`;
        await assertSucceeds(set(ref(partner, reqPath), { by: 'partner-uid', length: 10, vibe: 'mixed', at: Date.now() }));
        await assertSucceeds(get(ref(host, reqPath)));
        await assertFails(set(ref(partner, reqPath), { by: 'host-uid', length: 10, vibe: 'mixed', at: Date.now() }));
        await assertFails(set(ref(outsider, reqPath), { by: 'outsider-uid', length: 10, vibe: 'mixed', at: Date.now() }));
        await assertSucceeds(remove(ref(host, reqPath)));

        const deckPath = `rooms/${roomCode}/roundDeck`;
        await assertSucceeds(set(ref(partner, deckPath), { id: 'r1', ids: ['a', 'b', 'c'], by: 'partner-uid' }));
        await assertSucceeds(get(ref(host, deckPath)));
        await assertFails(set(ref(partner, deckPath), { id: 'r2', ids: ['a'], by: 'host-uid' }));
        await assertFails(set(ref(outsider, deckPath), { id: 'r3', ids: ['a'], by: 'outsider-uid' }));

        const presencePath = `rooms/${roomCode}/presence`;
        await assertSucceeds(set(ref(host, `${presencePath}/host`), { online: true, lastSeen: Date.now() }));
        await assertSucceeds(set(ref(partner, `${presencePath}/partner`), { online: false, lastSeen: Date.now() }));
        await assertFails(set(ref(partner, `${presencePath}/host`), { online: false, lastSeen: Date.now() }));
        await assertFails(set(ref(outsider, `${presencePath}/partner`), { online: true, lastSeen: Date.now() }));
        await assertFails(set(ref(host, `${presencePath}/host`), { online: 'yes', lastSeen: Date.now() }));
        await assertSucceeds(get(ref(partner, presencePath)));
        await assertFails(get(ref(outsider, presencePath)));

        console.log('Firebase Realtime Database rules tests passed.');
    } finally {
        await environment.cleanup();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
