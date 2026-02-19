/*
    Copyright (C) 2022 Alexander Emanuelsson (alexemanuelol)

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU General Public License for more details.

    You should have received a copy of the GNU General Public License
    along with this program.  If not, see <https://www.gnu.org/licenses/>.

    https://github.com/alexemanuelol/rustplusplus

*/

const Fs = require('fs');
const Path = require('path');
const RustPlusLib = require('@liamcottle/rustplus.js');
const Translate = require('translate');

const Client = require('../../index.ts');
const Constants = require('../util/constants.js');
const Decay = require('../util/decay.js');
const DiscordEmbeds = require('../discordTools/discordEmbeds');
const DiscordMessages = require('../discordTools/discordMessages.js');
const DiscordVoice = require('../discordTools/discordVoice.js');
const DiscordTools = require('../discordTools/discordTools.js');
const InGameChatHandler = require('../handlers/inGameChatHandler.js');
const InstanceUtils = require('../util/instanceUtils.js');
const Languages = require('../util/languages.js');
const Logger = require('./Logger.js');
const Map = require('../util/map.js');
const RustPlusLite = require('../structures/RustPlusLite');
const BattlemetricsHandler = require('../handlers/battlemetricsHandler.js');
const Scrape = require('../util/scrape.js');
const TeamHandler = require('../handlers/teamHandler.js');
const Timer = require('../util/timer.js');

const TOKENS_LIMIT = 24;        /* Per player */
const TOKENS_REPLENISH = 3;     /* Per second */

class RustPlus extends RustPlusLib {
    constructor(guildId, serverIp, appPort, steamId, playerToken) {
        super(serverIp, appPort, steamId, playerToken);

        this.serverId = `${this.server}-${this.port}`;
        this.guildId = guildId;

        this.leaderRustPlusInstance = null;
        this.uptimeServer = null;

        /* Status flags */
        this.isOperational = false;         /* Connected to the server, and request is verified. */
        this.isDeleted = false;             /* Is the rustplus instance deleted? */
        this.isNewConnection = false;       /* Is it an actively selected connection (pressed CONNECT button)? */
        this.isFirstPoll = true;            /* Is this the first poll since connection started? */

        /* Interval ids */
        this.pollingTaskId = 0;             /* The id of the main polling mechanism of the rustplus instance. */
        this.tokensReplenishTaskId = 0;     /* The id of the replenish task for rustplus tokens. */

        /* Other variable initializations */
        this.tokens = 24;                           /* The amount of tokens that is available at start. */
        this.timers = new Object();                 /* Stores all custom timers that are created. */
        this.markers = new Object();                /* Stores all custom markers that are created. */
        this.storageMonitors = new Object();        /* Contain content information of paired storage monitors. */
        this.currentSwitchTimeouts = new Object();  /* Stores timer ids for auto ON/OFF Smart Switch timeouts. */
        this.passedFirstSunriseOrSunset = false;    /* Becomes true when first sunrise/sunset. */
        this.startTimeObject = new Object();        /* Stores in-game time points before first sunrise/sunset. */
        this.informationIntervalCounter = 0;        /* Counter to decide when information should be updated. */
        this.storageMonitorIntervalCounter = 0;     /* Counter to decide when storage monitors should be updated */
        this.smartSwitchIntervalCounter = 10;       /* Counter to decide when smart switches should be updated */
        this.smartAlarmIntervalCounter = 20;        /* Counter to decide when smart alarms should be updated */
        this.interactionSwitches = [];              /* Stores the ids of smart switches that are interacted in-game. */
        this.messagesSentByBot = [];                /* Stores the last messages sent by the bot to the team chat */
        this.muteUnmuteTimeout = null;                   /* Timeout id for auto-unmute after timed mute */
        this.pingInterval = null;                        /* Interval id for periodic ping broadcasts */
        this.pingTimeout = null;                         /* Timeout id for auto-stop ping after duration */
        this.alertList = [];                             /* Player names to watch for connect/disconnect */
        this.watchZones = [];                            /* {name, x, y, radius, alerted: Set} grid watches */

        /* Chat handler variables */
        this.inGameChatQueue = [];
        this.inGameChatTimeout = null;

        /* Stores found vending machine items that are subscribed to */
        this.foundSubscriptionItems = { all: [], buy: [], sell: [] };

        /* When a new item is added to subscription list, dont notify about the already available items. */
        this.firstPollItems = { all: [], buy: [], sell: [] };

        this.allConnections = [];
        this.playerConnections = new Object();
        this.allDeaths = [];
        this.playerDeaths = new Object();
        this.events = {
            all: [],
            cargo: [],
            heli: [],
            small: [],
            large: [],
            chinook: []
        };
        this.patrolHelicopterTracers = new Object();
        this.cargoShipTracers = new Object();

        /* Rustplus structures */
        this.map = null;            /* Stores the Map structure. */
        this.info = null;           /* Stores the Info structure. */
        this.time = null;           /* Stores the Time structure. */
        this.team = null;           /* Stores the Team structure. */
        this.mapMarkers = null;     /* Stores the MapMarkers structure. */

        this.loadRustPlusEvents();
    }

    loadRustPlusEvents() {
        const eventFiles = Fs.readdirSync(
            Path.join(__dirname, '..', 'rustplusEvents')).filter(file => file.endsWith('.js'));
        for (const file of eventFiles) {
            const event = require(`../rustplusEvents/${file}`);
            this.on(event.name, (...args) => event.execute(this, Client.client, ...args));
        }
    }

    loadMarkers() {
        const instance = Client.client.getInstance(this.guildId);

        for (const [name, location] of Object.entries(instance.serverList[this.serverId].markers)) {
            this.markers[name] = { x: location.x, y: location.y, location: location.location };
        }
    }

    build() {
        const instance = Client.client.getInstance(this.guildId);

        /* Setup the logger */
        this.logger = new Logger(Path.join(__dirname, '..', '..', `logs/${this.guildId}.log`), 'guild');
        this.logger.setGuildId(this.guildId);
        this.logger.serverName = instance.serverList[this.serverId].title;

        /* Setup settings */
        this.generalSettings = instance.generalSettings;
        this.notificationSettings = instance.notificationSettings;

        this.connect();
    }

    updateLeaderRustPlusLiteInstance() {
        if (this.leaderRustPlusInstance !== null) {
            if (Client.client.rustplusLiteReconnectTimers[this.guildId]) {
                clearTimeout(Client.client.rustplusLiteReconnectTimers[this.guildId]);
                Client.client.rustplusLiteReconnectTimers[this.guildId] = null;
            }
            this.leaderRustPlusInstance.isActive = false;
            this.leaderRustPlusInstance.disconnect();
            this.leaderRustPlusInstance = null;
        }

        const instance = Client.client.getInstance(this.guildId);
        const leader = this.team.leaderSteamId;
        if (leader === this.playerId) return;
        if (!(leader in instance.serverListLite[this.serverId])) return;
        const serverLite = instance.serverListLite[this.serverId][leader];

        this.leaderRustPlusInstance = new RustPlusLite(
            this.guildId,
            this.logger,
            this,
            serverLite.serverIp,
            serverLite.appPort,
            serverLite.steamId,
            serverLite.playerToken
        );
        this.leaderRustPlusInstance.connect();
    }

    isServerAvailable() {
        const instance = Client.client.getInstance(this.guildId);
        return instance.serverList.hasOwnProperty(this.serverId);
    }

    updateConnections(steamId, str) {
        const time = Timer.getCurrentDateTime();
        const savedString = `${time} - ${str}`;

        if (this.allConnections.length === 10) {
            this.allConnections.pop();
        }
        this.allConnections.unshift(savedString)

        if (!this.playerConnections.hasOwnProperty(steamId)) {
            this.playerConnections[steamId] = [];
        }

        if (this.playerConnections[steamId].length === 10) {
            this.playerConnections[steamId].pop();
        }
        this.playerConnections[steamId].unshift(savedString);
    }

    updateDeaths(steamId, data) {
        const time = Timer.getCurrentDateTime();
        data['time'] = time;

        if (this.allDeaths.length === 10) {
            this.allDeaths.pop();
        }
        this.allDeaths.unshift(data)

        if (!this.playerDeaths.hasOwnProperty(steamId)) {
            this.playerDeaths[steamId] = [];
        }

        if (this.playerDeaths[steamId].length === 10) {
            this.playerDeaths[steamId].pop();
        }
        this.playerDeaths[steamId].unshift(data);
    }

    updateEvents(event, message) {
        const commandCargoEn = `${Client.client.intlGet('en', 'commandSyntaxCargo')}`;
        const commandHeliEn = `${Client.client.intlGet('en', 'commandSyntaxHeli')}`;
        const commandSmallEn = `${Client.client.intlGet('en', 'commandSyntaxSmall')}`;
        const commandLargeEn = `${Client.client.intlGet('en', 'commandSyntaxLarge')}`;
        const commandChinookEn = `${Client.client.intlGet('en', 'commandSyntaxChinook')}`;
        if (![commandCargoEn, commandHeliEn, commandSmallEn, commandLargeEn, commandChinookEn].includes(event)) return;

        const str = `${Timer.getCurrentDateTime()} - ${message}`;

        if (this.events['all'].length === 10) {
            this.events['all'].pop();
        }
        this.events['all'].unshift(str);

        if (this.events[event].length === 10) {
            this.events[event].pop();
        }
        this.events[event].unshift(str);
    }

    updateBotMessages(message) {
        if (this.messagesSentByBot.length >= Constants.BOT_MESSAGE_HISTORY_LIMIT) {
            this.messagesSentByBot.pop();
        }
        this.messagesSentByBot.unshift(message);
    }

    deleteThisRustplusInstance() {
        this.isDeleted = true;
        this.disconnect();

        /* Clean up timers */
        if (this.muteUnmuteTimeout) {
            clearTimeout(this.muteUnmuteTimeout);
            this.muteUnmuteTimeout = null;
        }
        this.stopPing();
        this.alertList = [];
        this.watchZones = [];

        if (Client.client.rustplusInstances.hasOwnProperty(this.guildId)) {
            if (Client.client.rustplusInstances[this.guildId].serverId === this.serverId) {
                delete Client.client.rustplusInstances[this.guildId];
                return true;
            }
        }
        return false;
    }

    log(title, text, level = 'info') {
        this.logger.log(title, text, level);
    }

    logInGameCommand(type = 'Default', message) {
        const args = new Object();
        args['type'] = type;
        args['command'] = message.broadcast.teamMessage.message.message;
        args['user'] = `${message.broadcast.teamMessage.message.name}`;
        args['user'] += ` (${message.broadcast.teamMessage.message.steamId.toString()})`;

        this.log(Client.client.intlGet(null, 'infoCap'), Client.client.intlGet(null, `logInGameCommand`, args));
    }

    sendInGameMessage(message) {
        /* Dedup: prevent sending the exact same message within 5 seconds */
        if (!this._sentMessageDedup) this._sentMessageDedup = Object.create(null);
        const now = Date.now();
        const msgKey = typeof message === 'string' ? message : JSON.stringify(message);
        if (this._sentMessageDedup[msgKey] && (now - this._sentMessageDedup[msgKey]) < 5000) {
            return;
        }
        this._sentMessageDedup[msgKey] = now;
        /* Clean old dedup entries periodically */
        const keys = Object.keys(this._sentMessageDedup);
        if (keys.length > 200) {
            for (const key of keys) {
                if (now - this._sentMessageDedup[key] > 10000) delete this._sentMessageDedup[key];
            }
        }
        InGameChatHandler.inGameChatHandler(this, Client.client, message);
    }

    async sendEvent(setting, text, event, embed_color, firstPoll = false, image = null) {
        const img = (image !== null) ? image : setting.image;

        this.updateEvents(event, text);

        if (!firstPoll && setting.discord) {
            await DiscordMessages.sendDiscordEventMessage(this.guildId, this.serverId, text, img, embed_color);
        }
        if (!firstPoll && setting.inGame) {
            await this.sendInGameMessage(`${text}`);
        }
        if (!firstPoll && setting.voice) {
            await DiscordVoice.sendDiscordVoiceMessage(this.guildId, text);
        }
        this.log(Client.client.intlGet(null, 'eventCap'), text);
    }

    replenishTokens() {
        this.tokens += TOKENS_REPLENISH;
        if (this.tokens > TOKENS_LIMIT) this.tokens = TOKENS_LIMIT;
    }

    async waitForAvailableTokens(cost) {
        let timeoutCounter = 0;
        while (this.tokens < cost) {
            if (timeoutCounter === 90) return false;

            await Timer.sleep(1000 / 3);
            timeoutCounter += 1;
        }
        this.tokens -= cost;
        return true;
    }

    async turnSmartSwitchAsync(id, value, timeout = 10000) {
        if (value) {
            return await this.turnSmartSwitchOnAsync(id, timeout);
        }
        else {
            return await this.turnSmartSwitchOffAsync(id, timeout);
        }
    }

    async turnSmartSwitchOnAsync(id, timeout = 10000) {
        try {
            return await this.setEntityValueAsync(id, true, timeout);
        }
        catch (e) {
            return e;
        }
    }

    async turnSmartSwitchOffAsync(id, timeout = 10000) {
        try {
            return await this.setEntityValueAsync(id, false, timeout);
        }
        catch (e) {
            return e;
        }
    }

    async setEntityValueAsync(id, value, timeout = 10000) {
        try {
            if (!(await this.waitForAvailableTokens(1))) {
                return { error: Client.client.intlGet(null, 'tokensDidNotReplenish') };
            }

            return await this.sendRequestAsync({
                entityId: id,
                setEntityValue: {
                    value: value
                }
            }, timeout).catch((e) => {
                return e;
            });
        }
        catch (e) {
            return e;
        }
    }

    async sendTeamMessageAsync(message, timeout = 10000) {
        try {
            if (!(await this.waitForAvailableTokens(2))) {
                return { error: Client.client.intlGet(null, 'tokensDidNotReplenish') };
            }

            return await this.sendRequestAsync({
                sendTeamMessage: {
                    message: message
                }
            }, timeout).catch((e) => {
                return e;
            });
        }
        catch (e) {
            return e;
        }
    }

    async getEntityInfoAsync(id, timeout = 10000) {
        try {
            if (!(await this.waitForAvailableTokens(1))) {
                return { error: Client.client.intlGet(null, 'tokensDidNotReplenish') };
            }

            return await this.sendRequestAsync({
                entityId: id,
                getEntityInfo: {}
            }, timeout).catch((e) => {
                return e;
            });
        }
        catch (e) {
            return e;
        }
    }

    async getMapAsync(timeout = 30000) {
        try {
            if (!(await this.waitForAvailableTokens(5))) {
                return { error: Client.client.intlGet(null, 'tokensDidNotReplenish') };
            }

            return await this.sendRequestAsync({
                getMap: {}
            }, timeout).catch((e) => {
                return e;
            });
        }
        catch (e) {
            return e;
        }
    }

    async getTimeAsync(timeout = 10000) {
        try {
            if (!(await this.waitForAvailableTokens(1))) {
                return { error: Client.client.intlGet(null, 'tokensDidNotReplenish') };
            }

            return await this.sendRequestAsync({
                getTime: {}
            }, timeout).catch((e) => {
                return e;
            });
        }
        catch (e) {
            return e;
        }
    }

    async getMapMarkersAsync(timeout = 10000) {
        try {
            if (!(await this.waitForAvailableTokens(1))) {
                return { error: Client.client.intlGet(null, 'tokensDidNotReplenish') };
            }

            return await this.sendRequestAsync({
                getMapMarkers: {}
            }, timeout).catch((e) => {
                return e;
            });
        }
        catch (e) {
            return e;
        }
    }

    async getInfoAsync(timeout = 10000) {
        try {
            if (!(await this.waitForAvailableTokens(1))) {
                return { error: Client.client.intlGet(null, 'tokensDidNotReplenish') };
            }

            return await this.sendRequestAsync({
                getInfo: {}
            }, timeout).catch((e) => {
                return e;
            });
        }
        catch (e) {
            return e;
        }
    }

    async getTeamInfoAsync(timeout = 10000) {
        try {
            if (!(await this.waitForAvailableTokens(1))) {
                return { error: Client.client.intlGet(null, 'tokensDidNotReplenish') };
            }

            return await this.sendRequestAsync({
                getTeamInfo: {}
            }, timeout).catch((e) => {
                return e;
            });
        }
        catch (e) {
            return e;
        }
    }

    async subscribeToCameraAsync(identifier, timeout = 10000) {
        try {
            if (!(await this.waitForAvailableTokens(1))) {
                return { error: Client.client.intlGet(null, 'tokensDidNotReplenish') };
            }

            return await this.sendRequestAsync({
                cameraSubscribe: {
                    cameraId: identifier
                }
            }, timeout).catch((e) => {
                return e;
            });
        }
        catch (e) {
            return e;
        }
    }

    async unsubscribeFromCameraAsync(timeout = 10000) {
        try {
            if (!(await this.waitForAvailableTokens(1))) {
                return { error: Client.client.intlGet(null, 'tokensDidNotReplenish') };
            }

            return await this.sendRequestAsync({
                cameraUnsubscribe: {}
            }, timeout).catch((e) => {
                return e;
            });
        }
        catch (e) {
            return e;
        }
    }

    async sendCameraInputAsync(buttons, x, y, timeout = 1000) {
        try {
            if (!(await this.waitForAvailableTokens(0.01))) {
                return { error: Client.client.intlGet(null, 'tokensDidNotReplenish') };
            }

            return await this.sendRequestAsync({
                cameraInput: {
                    buttons: buttons,
                    mouseDelta: {
                        x: x,
                        y: y
                    }
                }
            }, timeout).catch((e) => {
                return e;
            });
        }
        catch (e) {
            return e;
        }
    }

    async promoteToLeaderAsync(steamId, timeout = 10000) {
        try {
            if (!(await this.waitForAvailableTokens(1))) {
                return { error: Client.client.intlGet(null, 'tokensDidNotReplenish') };
            }

            return await this.sendRequestAsync({
                promoteToLeader: {
                    steamId: steamId
                }
            }, timeout).catch((e) => {
                return e;
            });
        }
        catch (e) {
            return e;
        }
    }

    async getTeamChatAsync(timeout = 10000) {
        try {
            if (!(await this.waitForAvailableTokens(1))) {
                return { error: Client.client.intlGet(null, 'tokensDidNotReplenish') };
            }

            return await this.sendRequestAsync({
                getTeamChat: {}
            }, timeout).catch((e) => {
                return e;
            })
        }
        catch (e) {
            return e;
        }
    }

    async checkSubscriptionAsync(id, timeout = 10000) {
        try {
            if (!(await this.waitForAvailableTokens(1))) {
                return { error: Client.client.intlGet(null, 'tokensDidNotReplenish') };
            }

            return await this.sendRequestAsync({
                entityId: id,
                checkSubscription: {}
            }, timeout).catch((e) => {
                return e;
            });
        }
        catch (e) {
            return e;
        }
    }

    async setSubscriptionAsync(id, value, timeout = 10000) {
        try {
            if (!(await this.waitForAvailableTokens(1))) {
                return { error: Client.client.intlGet(null, 'tokensDidNotReplenish') };
            }

            return await this.sendRequestAsync({
                entityId: id,
                setSubscription: {
                    value: value
                }
            }, timeout).catch((e) => {
                return e;
            });
        }
        catch (e) {
            return e;
        }
    }

    async getCameraFrameAsync(identifier, frame, timeout = 10000) {
        try {
            if (!(await this.waitForAvailableTokens(2))) {
                return { error: Client.client.intlGet(null, 'tokensDidNotReplenish') };
            }

            return await this.sendRequestAsync({
                getCameraFrame: {
                    identifier: identifier,
                    frame: frame
                }
            }, timeout).catch((e) => {
                return e;
            });
        }
        catch (e) {
            return e;
        }
    }

    async isResponseValid(response) {
        if (response === undefined) {
            this.log(Client.client.intlGet(null, 'errorCap'),
                Client.client.intlGet(null, 'responseIsUndefined'), 'error');
            return false;
        }
        else if (response.toString() === 'Error: Timeout reached while waiting for response') {
            this.log(Client.client.intlGet(null, 'errorCap'),
                Client.client.intlGet(null, 'responseTimeout'), 'error');
            return false;
        }
        else if (response.hasOwnProperty('error')) {
            this.log(Client.client.intlGet(null, 'errorCap'), Client.client.intlGet(null, 'responseContainError', {
                error: response.error
            }), 'error');
            return false;
        }
        else if (Object.keys(response).length === 0) {
            this.log(Client.client.intlGet(null, 'errorCap'),
                Client.client.intlGet(null, 'responseIsEmpty'), 'error');
            clearInterval(this.pollingTaskId);
            return false;
        }
        return true;
    }

    /* Commands */

    getCommandAfk() {
        let string = '';
        for (const player of this.team.players) {
            if (player.isOnline) {
                if (player.getAfkSeconds() >= Constants.AFK_TIME_SECONDS) {
                    string += `${player.name} [${player.getAfkTime('dhs')}], `;
                }
            }
        }

        return string !== '' ? `${string.slice(0, -2)}.` : Client.client.intlGet(this.guildId, 'noOneIsAfk');
    }

    getCommandAlive(command) {
        const prefix = this.generalSettings.prefix;
        const commandAlive = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxAlive')}`;
        const commandAliveEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxAlive')}`;
        let name = null;

        if (command.toLowerCase() === `${commandAlive}` || command.toLowerCase() === `${commandAliveEn}`) {
            const player = this.team.getPlayerLongestAlive();
            return Client.client.intlGet(this.guildId, 'hasBeenAliveLongest', {
                name: player.name,
                time: player.getAliveTime()
            });
        }
        else if (command.toLowerCase().startsWith(`${commandAlive} `)) {
            name = command.slice(`${commandAlive} `.length).trim();
        }
        else if (command.toLowerCase().startsWith(`${commandAliveEn} `)) {
            name = command.slice(`${commandAliveEn} `.length).trim();
        }

        if (name === null) return null;

        for (const player of this.team.players) {
            if (player.name.includes(name)) {
                return Client.client.intlGet(this.guildId, 'playerHasBeenAliveFor', {
                    name: player.name,
                    time: player.getAliveTime()
                });
            }
        }

        return Client.client.intlGet(this.guildId, 'couldNotFindTeammate', {
            name: name
        });
    }

    getCommandCargo(isInfoChannel = false) {
        const strings = [];
        let unhandled = this.mapMarkers.cargoShips.map(e => e.id);
        for (const [id, timer] of Object.entries(this.mapMarkers.cargoShipEgressTimers)) {
            const cargoShip = this.mapMarkers.getMarkerByTypeId(this.mapMarkers.types.CargoShip, parseInt(id));
            const time = Timer.getTimeLeftOfTimer(timer);
            if (time) {
                if (isInfoChannel) {
                    return Client.client.intlGet(this.guildId, 'egressInTime', {
                        time: Timer.getTimeLeftOfTimer(timer, 's'),
                        location: cargoShip.location.string
                    });
                }
                else {
                    strings.push(Client.client.intlGet(this.guildId, 'timeBeforeCargoEntersEgress', {
                        time: time,
                        location: cargoShip.location.string
                    }));
                }
            }
            unhandled = unhandled.filter(e => e != parseInt(id));
        }

        if (unhandled.length > 0) {
            for (const id of unhandled) {
                const cargoShip = this.mapMarkers.getMarkerByTypeId(this.mapMarkers.types.CargoShip, id);
                if (cargoShip.onItsWayOut) {
                    if (isInfoChannel) {
                        return Client.client.intlGet(this.guildId, 'leavingMapAt', {
                            location: cargoShip.location.string
                        });
                    }
                    else {
                        strings.push(Client.client.intlGet(this.guildId, 'cargoLeavingMapAt', {
                            location: cargoShip.location.string
                        }));
                    }
                }
                else {
                    if (isInfoChannel) {
                        return Client.client.intlGet(this.guildId, 'cargoAt', {
                            location: cargoShip.location.string
                        });
                    }
                    else {
                        strings.push(Client.client.intlGet(this.guildId, 'cargoLocatedAt', {
                            location: cargoShip.location.string
                        }));
                    }
                }
            }
        }

        if (strings.length === 0) {
            if (this.mapMarkers.timeSinceCargoShipWasOut === null) {
                if (isInfoChannel) {
                    return Client.client.intlGet(this.guildId, 'notActive');;
                }
                else {
                    return Client.client.intlGet(this.guildId, 'cargoNotCurrentlyOnMap');
                }
            }
            else {
                const secondsSince = (new Date() - this.mapMarkers.timeSinceCargoShipWasOut) / 1000;
                if (isInfoChannel) {
                    return Client.client.intlGet(this.guildId, 'timeSinceLast', {
                        time: Timer.secondsToFullScale(secondsSince)
                    });
                }
                else {
                    return Client.client.intlGet(this.guildId, 'timeSinceCargoLeft', {
                        time: Timer.secondsToFullScale(secondsSince)
                    });
                }
            }
        }

        return strings;
    }

    getCommandChinook(isInfoChannel = false) {
        const strings = [];
        for (const ch47 of this.mapMarkers.ch47s) {
            if (ch47.ch47Type === 'crate') {
                if (isInfoChannel) {
                    return Client.client.intlGet(this.guildId, 'atLocation', {
                        location: ch47.location.string
                    });
                }
                else {
                    strings.push(Client.client.intlGet(this.guildId, 'chinook47Located', {
                        location: ch47.location.string
                    }));
                }
            }
        }

        if (strings.length === 0) {
            if (this.mapMarkers.timeSinceCH47WasOut === null) {
                return isInfoChannel ? Client.client.intlGet(this.guildId, 'notActive') :
                    Client.client.intlGet(this.guildId, 'chinook47NotOnMap');
            }
            else {
                const secondsSince = (new Date() - this.mapMarkers.timeSinceCH47WasOut) / 1000;
                if (isInfoChannel) {
                    return Client.client.intlGet(this.guildId, 'timeSinceLast', {
                        time: Timer.secondsToFullScale(secondsSince, 's')
                    });
                }
                else {
                    strings.push(Client.client.intlGet(this.guildId, 'timeSinceChinook47OnMap', {
                        time: Timer.secondsToFullScale(secondsSince)
                    }));
                }
            }
        }

        return strings;
    }

    getCommandConnection(command) {
        const prefix = this.generalSettings.prefix;
        const commandConnection = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxConnection')}`;
        const commandConnectionEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxConnection')}`;
        const commandConnections = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxConnections')}`;
        const commandConnectionsEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxConnections')}`;

        if (command.toLowerCase().startsWith(`${commandConnections}`) ||
            command.toLowerCase().startsWith(`${commandConnectionsEn}`)) {
            let number = null;
            if (command.toLowerCase().startsWith(`${commandConnections}`)) {
                number = parseInt(command.slice(`${commandConnections}`.length).trim());
            }
            else {
                number = parseInt(command.slice(`${commandConnectionsEn}`.length).trim());
            }

            if (this.allConnections.length === 0) {
                return Client.client.intlGet(this.guildId, 'noRegisteredConnectionEvents');
            }

            const strings = [];
            let counter = 1;
            for (const event of this.allConnections) {
                if (counter === 6) break;
                if (number === counter) return event;

                strings.push(event);
                counter += 1;
            }

            return strings;
        }
        else if (command.toLowerCase().startsWith(`${commandConnection} `) ||
            command.toLowerCase().startsWith(`${commandConnectionEn} `)) {
            if (command.toLowerCase().startsWith(`${commandConnection} `)) {
                command = command.slice(`${commandConnection} `.length).trim();
            }
            else {
                command = command.slice(`${commandConnectionEn} `.length).trim();
            }
            const name = command.replace(/ .*/, '');
            const number = parseInt(command.slice(name.length + 1));

            for (const player of this.team.players) {
                if (player.name.includes(name)) {
                    if (!this.playerConnections.hasOwnProperty(player.steamId)) {
                        this.playerConnections[player.steamId] = [];
                    }

                    if (this.playerConnections[player.steamId].length === 0) {
                        return Client.client.intlGet(this.guildId, 'noRegisteredConnectionEventsUser', {
                            user: player.name
                        });
                    }

                    const strings = [];
                    let counter = 1;
                    for (const event of this.playerConnections[player.steamId]) {
                        if (counter === 6) break;
                        if (number === counter) return event;

                        strings.push(event);
                        counter += 1;
                    }

                    return strings;
                }
            }

            return Client.client.intlGet(this.guildId, 'couldNotFindTeammate', {
                name: name
            });
        }

        return null;
    }

    getCommandCraft(command) {
        const prefix = this.generalSettings.prefix;
        const commandCraft = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxCraft')}`;
        const commandCraftEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxCraft')}`;

        if (command.toLowerCase().startsWith(`${commandCraft} `)) {
            command = command.slice(`${commandCraft} `.length).trim();
        }
        else {
            command = command.slice(`${commandCraftEn} `.length).trim();
        }

        const words = command.split(' ');
        const lastWord = words[words.length - 1];
        const lastWordLength = lastWord.length;
        const restString = command.slice(0, -(lastWordLength)).trim();

        let itemSearchName = null, itemSearchQuantity = null;
        if (isNaN(lastWord)) {
            itemSearchName = command;
            itemSearchQuantity = 1;
        }
        else {
            itemSearchName = restString;
            itemSearchQuantity = parseInt(lastWord);
        }

        const item = Client.client.items.getClosestItemIdByName(itemSearchName)
        if (item === null || itemSearchName === '') {
            const str = Client.client.intlGet(this.guildId, 'noItemWithNameFound', {
                name: itemSearchName
            });
            return str;
        }

        const itemId = item;
        const itemName = Client.client.items.getName(itemId);
        const quantity = itemSearchQuantity;

        const craftDetails = Client.client.rustlabs.getCraftDetailsById(itemId);
        if (craftDetails === null) {
            const str = Client.client.intlGet(this.guildId, 'couldNotFindCraftDetails', {
                name: itemName
            });
            return str;
        }

        let str = `${itemName} `;
        if (quantity === 1) {
            str += `(${craftDetails[2].timeString}): `;
        }
        else {
            const time = Timer.secondsToFullScale(craftDetails[2].time * quantity, '', true);
            str += `x${quantity} (${time}): `;
        }

        for (const ingredient of craftDetails[2].ingredients) {
            const ingredientName = Client.client.items.getName(ingredient.id);
            str += `${ingredientName} x${ingredient.quantity * quantity}, `;
        }

        str = str.slice(0, -2);

        return str;
    }

    getCommandRaid(command) {
        const prefix = this.generalSettings.prefix;
        const commandRaid = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxRaid')}`;
        const commandRaidEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxRaid')}`;

        if (command.toLowerCase().startsWith(`${commandRaid} `)) {
            command = command.slice(`${commandRaid} `.length).trim();
        }
        else {
            command = command.slice(`${commandRaidEn} `.length).trim();
        }

        if (command === '') {
            return Client.client.intlGet(this.guildId, 'raidUsage');
        }

        const durabilityDetails = Client.client.rustlabs.getDurabilityDetailsByName(command, 'explosive');
        if (durabilityDetails === null) {
            return Client.client.intlGet(this.guildId, 'noRaidDataFound', { name: command });
        }

        const [type, id, details, content] = durabilityDetails;
        const itemName = type === 'items' ? Client.client.items.getName(id) : id;

        /* Key raid tool IDs */
        const RAID_TOOLS = {
            '-1843426638': 'C4',
            '349762871': 'Satchel',
            '-742865266': 'Rocket',
            '-1841918730': 'Explo 5.56'
        };

        const parts = [];
        for (const entry of content) {
            if (RAID_TOOLS[entry.toolId]) {
                let part = `${RAID_TOOLS[entry.toolId]} x${entry.quantity}`;
                if (entry.sulfur) part += ` (${entry.sulfur} sulfur)`;
                parts.push(part);
            }
        }

        if (parts.length === 0) {
            return Client.client.intlGet(this.guildId, 'noRaidDataFound', { name: itemName });
        }

        return `${itemName}: ${parts.join(' | ')}`;
    }

    getCommandCraftcalc(command) {
        const prefix = this.generalSettings.prefix;
        const commandCraftcalc = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxCraftcalc')}`;
        const commandCraftcalcEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxCraftcalc')}`;

        if (command.toLowerCase().startsWith(`${commandCraftcalc} `)) {
            command = command.slice(`${commandCraftcalc} `.length).trim();
        }
        else {
            command = command.slice(`${commandCraftcalcEn} `.length).trim();
        }

        if (command === '') {
            return Client.client.intlGet(this.guildId, 'craftcalcUsage');
        }

        /* Parse item name and optional quantity */
        const words = command.split(' ');
        const lastWord = words[words.length - 1];
        let itemSearchName, quantity;
        if (!isNaN(lastWord) && words.length > 1) {
            itemSearchName = words.slice(0, -1).join(' ');
            quantity = parseInt(lastWord);
        }
        else {
            itemSearchName = command;
            quantity = 1;
        }

        const itemId = Client.client.items.getClosestItemIdByName(itemSearchName);
        if (itemId === null || itemSearchName === '') {
            return Client.client.intlGet(this.guildId, 'noItemWithNameFound', {
                name: itemSearchName
            });
        }

        const itemName = Client.client.items.getName(itemId);

        /* Recursively resolve all raw materials */
        const rawMaterials = {};
        const resolveIngredients = (id, qty, depth) => {
            if (depth > 10) {
                const name = Client.client.items.getName(id) || id;
                rawMaterials[name] = (rawMaterials[name] || 0) + qty;
                return;
            }
            const craftDetails = Client.client.rustlabs.getCraftDetailsById(id);
            if (craftDetails === null) {
                /* Raw material — can't be crafted further */
                const name = Client.client.items.getName(id) || id;
                rawMaterials[name] = (rawMaterials[name] || 0) + qty;
                return;
            }
            for (const ingredient of craftDetails[2].ingredients) {
                resolveIngredients(ingredient.id, ingredient.quantity * qty, depth + 1);
            }
        };

        resolveIngredients(itemId, quantity, 0);

        if (Object.keys(rawMaterials).length === 0) {
            return Client.client.intlGet(this.guildId, 'noItemWithNameFound', { name: itemName });
        }

        let str = quantity > 1 ? `${itemName} x${quantity}: ` : `${itemName}: `;
        const parts = [];
        for (const [name, qty] of Object.entries(rawMaterials)) {
            parts.push(`${name} x${Math.ceil(qty)}`);
        }
        str += parts.join(', ');

        return str;
    }

    getCommandPrice(command) {
        const prefix = this.generalSettings.prefix;
        const commandPrice = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxPrice')}`;
        const commandPriceEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxPrice')}`;

        if (command.toLowerCase().startsWith(`${commandPrice} `)) {
            command = command.slice(`${commandPrice} `.length).trim();
        }
        else {
            command = command.slice(`${commandPriceEn} `.length).trim();
        }

        if (command === '') {
            return Client.client.intlGet(this.guildId, 'priceUsage');
        }

        const itemId = Client.client.items.getClosestItemIdByName(command);
        if (itemId === null) {
            return Client.client.intlGet(this.guildId, 'noItemWithNameFound', { name: command });
        }

        const itemName = Client.client.items.getName(itemId);
        const results = [];

        for (const vm of this.mapMarkers.vendingMachines) {
            for (const order of (vm.sellOrders || [])) {
                if (order.itemId.toString() === itemId.toString()) {
                    const currencyName = Client.client.items.getName(order.currencyId) || '?';
                    results.push({
                        cost: order.costPerItem,
                        currency: currencyName,
                        qty: order.quantity,
                        stock: order.amountInStock,
                        location: vm.location ? vm.location.string : '?',
                        isBp: order.itemIsBlueprint
                    });
                }
            }
        }

        if (results.length === 0) {
            return Client.client.intlGet(this.guildId, 'priceNoneFound', { name: itemName });
        }

        /* Sort by cost ascending */
        results.sort((a, b) => a.cost - b.cost);

        const strings = [];
        const limit = Math.min(results.length, 5);
        for (let i = 0; i < limit; i++) {
            const r = results[i];
            const bpTag = r.isBp ? ' (BP)' : '';
            strings.push(`${r.cost}x ${r.currency} → ${r.qty}x ${itemName}${bpTag} [${r.location}] stk:${r.stock}`);
        }

        if (results.length > 5) {
            strings.push(`+${results.length - 5} more...`);
        }

        return strings;
    }

    getCommandCam(command) {
        const prefix = this.generalSettings.prefix;
        const commandCam = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxCam')}`;
        const commandCamEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxCam')}`;

        let monumentName = null;
        if (command.toLowerCase() === commandCam || command.toLowerCase() === commandCamEn) {
            /* No argument — list all monuments */
            const monuments = Object.keys(Client.client.cctv.cctvs);
            if (monuments.length === 0) {
                return Client.client.intlGet(this.guildId, 'camUsage');
            }
            return Client.client.intlGet(this.guildId, 'camMonuments', {
                list: monuments.join(', ')
            });
        }

        if (command.toLowerCase().startsWith(`${commandCam} `)) {
            monumentName = command.slice(`${commandCam} `.length).trim();
        }
        else if (command.toLowerCase().startsWith(`${commandCamEn} `)) {
            monumentName = command.slice(`${commandCamEn} `.length).trim();
        }

        if (!monumentName) return null;

        /* Search for closest matching monument name */
        const allMonuments = Object.keys(Client.client.cctv.cctvs);
        const searchLower = monumentName.toLowerCase();
        const found = allMonuments.find(m => m.toLowerCase().includes(searchLower));

        if (!found) {
            return Client.client.intlGet(this.guildId, 'camNotFound', { name: monumentName });
        }

        const codes = Client.client.cctv.getCodes(found);
        const dynamic = Client.client.cctv.isDynamic(found);

        let str = `${found}: ${codes.join(', ')}`;
        if (dynamic) {
            str += ` (${Client.client.intlGet(this.guildId, 'camDynamic')})`;
        }

        return str;
    }

    getCommandTc() {
        const instance = Client.client.getInstance(this.guildId);
        const strings = [];

        for (const [id, value] of Object.entries(instance.serverList[this.serverId].storageMonitors)) {
            if (value.type !== 'toolCupboard') continue;

            let status = '';
            if (value.decaying) {
                status = Client.client.intlGet(this.guildId, 'tcDecaying');
            }
            else {
                status = Client.client.intlGet(this.guildId, 'tcUpkeepOk');
            }

            /* Check protection time from runtime cache */
            const cached = this.storageMonitors[id];
            if (cached && cached.hasProtection && cached.expiry) {
                const now = Math.floor(Date.now() / 1000);
                const remaining = cached.expiry - now;
                if (remaining > 0) {
                    const protTime = Timer.secondsToFullScale(remaining);
                    status += ` | ${Client.client.intlGet(this.guildId, 'tcProtection', {
                        time: protTime
                    })}`;
                }
            }

            if (value.upkeep) {
                status += ` | ${Client.client.intlGet(this.guildId, 'commandSyntaxUpkeep')}: ${value.upkeep}`;
            }

            strings.push(`${value.name} [${id}]: ${status}`);
        }

        if (strings.length === 0) {
            return Client.client.intlGet(this.guildId, 'noTcFound');
        }

        return strings;
    }

    async getCommandDeath(command, callerSteamId) {
        const prefix = this.generalSettings.prefix;
        const commandDeath = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxDeath')}`;
        const commandDeathEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxDeath')}`;
        const commandDeaths = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxDeaths')}`;
        const commandDeathsEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxDeaths')}`;

        const teamInfo = await this.getTeamInfoAsync();
        if (!(await this.isResponseValid(teamInfo))) return null;
        TeamHandler.handler(this, Client.client, teamInfo.teamInfo);
        this.team.updateTeam(teamInfo.teamInfo);

        const caller = this.team.getPlayer(callerSteamId);

        if (command.toLowerCase().startsWith(`${commandDeaths}`) ||
            command.toLowerCase().startsWith(`${commandDeathsEn}`)) {
            let number = null;
            if (command.toLowerCase().startsWith(`${commandDeaths}`)) {
                number = parseInt(command.slice(`${commandDeaths}`.length).trim());
            }
            else {
                number = parseInt(command.slice(`${commandDeathsEn}`.length).trim());
            }

            if (this.allDeaths.length === 0) {
                return Client.client.intlGet(this.guildId, 'noRegisteredDeathEvents');
            }

            const strings = [];
            let counter = 1;
            for (const event of this.allDeaths) {
                if (counter === 6) break;
                const location = event.location;

                let str = `${event.time} - ${event.name}: `;
                if (event.location === null) {
                    if (counter === number) return `${str}${Client.client.intlGet(this.guildId, 'unknown')}`;
                    strings.push(`${str}${Client.client.intlGet(this.guildId, 'unknown')}`);
                }
                else {
                    const distance = Math.floor(Map.getDistance(caller.x, caller.y, location.x, location.y));
                    const direction = Map.getAngleBetweenPoints(caller.x, caller.y, location.x, location.y);
                    const grid = location.location;
                    str += Client.client.intlGet(this.guildId, 'distanceDirectionGrid', {
                        distance: distance, direction: direction, grid: grid
                    });
                    if (counter === number) return str;
                    strings.push(str);
                }

                counter += 1;
            }

            return strings;
        }

        if (command.toLowerCase().startsWith(`${commandDeath} `)) {
            command = command.slice(`${commandDeath} `.length).trim();
        }
        else {
            command = command.slice(`${commandDeathEn} `.length).trim();
        }
        const name = command.replace(/ .*/, '');
        const number = parseInt(command.slice(name.length + 1));

        for (const player of this.team.players) {
            if (player.name.includes(name)) {
                if (!this.playerDeaths.hasOwnProperty(player.steamId)) {
                    this.playerDeaths[player.steamId] = [];
                }

                if (this.playerDeaths[player.steamId].length === 0) {
                    return Client.client.intlGet(this.guildId, 'noRegisteredDeathEventsUser', {
                        user: player.name
                    });
                }

                const strings = [];
                let counter = 1;
                for (const event of this.playerDeaths[player.steamId]) {
                    if (counter === 6) break;
                    const location = event.location;

                    let str = `${event.time} - `;
                    if (event.location === null) {
                        if (counter === number) return `${str}${Client.client.intlGet(this.guildId, 'unknown')}`;
                        strings.push(`${str}${Client.client.intlGet(this.guildId, 'unknown')}`);
                    }
                    else {
                        const distance = Math.floor(Map.getDistance(caller.x, caller.y, location.x, location.y));
                        const direction = Map.getAngleBetweenPoints(caller.x, caller.y, location.x, location.y);
                        const grid = location.location;
                        str += Client.client.intlGet(this.guildId, 'distanceDirectionGrid', {
                            distance: distance, direction: direction, grid: grid
                        });
                        if (counter === number) return str;
                        strings.push(str);
                    }

                    counter += 1;
                }

                return strings;
            }
        }

        return Client.client.intlGet(this.guildId, 'couldNotIdentifyMember', {
            name: name
        });
    }

    getCommandDecay(command) {
        const prefix = this.generalSettings.prefix;
        const commandDecay = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxDecay')}`;
        const commandDecayEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxDecay')}`;

        if (command.toLowerCase().startsWith(`${commandDecay} `)) {
            command = command.slice(`${commandDecay} `.length).trim();
        }
        else {
            command = command.slice(`${commandDecayEn} `.length).trim();
        }

        const words = command.split(' ');
        const lastWord = words[words.length - 1];
        const lastWordLength = lastWord.length;
        const restString = command.slice(0, -(lastWordLength)).trim();

        let decayItemName = null, decayItemHp = null;
        if (isNaN(lastWord)) {
            decayItemName = command;
        }
        else {
            decayItemName = restString;
            decayItemHp = parseInt(lastWord);
        }

        let itemId = null;
        let type = 'items';

        let foundName = null;
        if (!foundName) {
            foundName = Client.client.rustlabs.getClosestOtherNameByName(decayItemName);
            if (foundName) {
                if (Client.client.rustlabs.decayData['other'].hasOwnProperty(foundName)) {
                    type = 'other';
                }
                else {
                    foundName = null;
                }
            }
        }

        if (!foundName) {
            foundName = Client.client.rustlabs.getClosestBuildingBlockNameByName(decayItemName);
            if (foundName) {
                if (Client.client.rustlabs.decayData['buildingBlocks'].hasOwnProperty(foundName)) {
                    type = 'buildingBlocks';
                }
                else {
                    foundName = null;
                }
            }
        }

        if (!foundName) {
            foundName = Client.client.items.getClosestItemIdByName(decayItemName);
            if (foundName) {
                if (!Client.client.rustlabs.decayData['items'].hasOwnProperty(foundName)) {
                    foundName = null;
                }
            }
        }

        if (!foundName) {
            const str = Client.client.intlGet(this.guildId, 'noItemWithNameFound', {
                name: decayItemName
            });
            return str;
        }
        itemId = foundName;

        let itemName = null;
        let decayDetails = null;
        if (type === 'items') {
            itemName = Client.client.items.getName(itemId);
            decayDetails = Client.client.rustlabs.getDecayDetailsById(itemId);
        }
        else {
            itemName = itemId;
            decayDetails = Client.client.rustlabs.getDecayDetailsByName(itemId);
        }

        if (decayDetails === null) {
            const str = Client.client.intlGet(this.guildId, 'couldNotFindDecayDetails', {
                name: itemName
            });
            return str;
        }

        const details = decayDetails[3];

        const hp = decayItemHp === null ? details.hp : decayItemHp;
        if (hp > details.hp) {
            const str = client.intlGet(this.guildId, 'hpExceedMax', {
                hp: hp,
                max: details.hp
            });
            return str;
        }

        const decayMultiplier = hp / details.hp;

        let decayString = `${itemName} (${hp}/${details.hp}) `;
        const decayStrings = [];
        if (details.decayString !== null) {
            let str = `${Client.client.intlGet(this.guildId, 'decay')}: `;
            if (hp === details.hp) {
                decayStrings.push(`${str}${details.decayString}`);
            }
            else {
                const time = Timer.secondsToFullScale(Math.floor(details.decay * decayMultiplier));
                decayStrings.push(`${str}${time}`);
            }
        }

        if (details.decayOutsideString !== null) {
            let str = `${Client.client.intlGet(this.guildId, 'outside')}: `;
            if (hp === details.hp) {
                decayStrings.push(`${str}${details.decayOutsideString}`);
            }
            else {
                const time = Timer.secondsToFullScale(Math.floor(details.decayOutside * decayMultiplier));
                decayStrings.push(`${str}${time}`);
            }
        }

        if (details.decayInsideString !== null) {
            let str = `${Client.client.intlGet(this.guildId, 'inside')}: `;
            if (hp === details.hp) {
                decayStrings.push(`${str}${details.decayInsideString}`);
            }
            else {
                const time = Timer.secondsToFullScale(Math.floor(details.decayInside * decayMultiplier));
                decayStrings.push(`${str}${time}`);
            }
        }

        if (details.decayUnderwaterString !== null) {
            let str = `${Client.client.intlGet(this.guildId, 'underwater')}: `;
            if (hp === details.hp) {
                decayStrings.push(`${str}${details.decayUnderwaterString}`);
            }
            else {
                const time = Timer.secondsToFullScale(Math.floor(details.decayUnderwater * decayMultiplier));
                decayStrings.push(`${str}${time}`);
            }
        }
        decayString += `${decayStrings.join(', ')}.`;

        return decayString;
    }

    getCommandDespawn(command) {
        const prefix = this.generalSettings.prefix;
        const commandDespawn = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxDespawn')}`;
        const commandDespawnEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxDespawn')}`;

        if (command.toLowerCase().startsWith(`${commandDespawn} `)) {
            command = command.slice(`${commandDespawn} `.length).trim();
        }
        else {
            command = command.slice(`${commandDespawnEn} `.length).trim();
        }

        const itemId = Client.client.items.getClosestItemIdByName(command);
        if (itemId === null) {
            return Client.client.intlGet(this.guildId, 'noItemWithNameFound', {
                name: command
            });
        }

        const itemName = Client.client.items.getName(itemId);
        const despawnDetails = Client.client.rustlabs.getDespawnDetailsById(itemId);
        if (despawnDetails === null) {
            return Client.client.intlGet(this.guildId, 'couldNotFindDespawnDetails', {
                name: itemName
            });
        }

        const despawnTime = despawnDetails[2].timeString;

        return Client.client.intlGet(this.guildId, 'despawnTimeOfItem', {
            item: itemName,
            time: despawnTime
        });
    }

    getCommandEvents(command) {
        const prefix = this.generalSettings.prefix;
        const commandEvents = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxEvents')}`;
        const commandEventsEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxEvents')}`;
        const commandCargo = `${Client.client.intlGet(this.guildId, 'commandSyntaxCargo')}`;
        const commandCargoEn = `${Client.client.intlGet('en', 'commandSyntaxCargo')}`;
        const commandHeli = `${Client.client.intlGet(this.guildId, 'commandSyntaxHeli')}`;
        const commandHeliEn = `${Client.client.intlGet('en', 'commandSyntaxHeli')}`;
        const commandSmall = `${Client.client.intlGet(this.guildId, 'commandSyntaxSmall')}`;
        const commandSmallEn = `${Client.client.intlGet('en', 'commandSyntaxSmall')}`;
        const commandLarge = `${Client.client.intlGet(this.guildId, 'commandSyntaxLarge')}`;
        const commandLargeEn = `${Client.client.intlGet('en', 'commandSyntaxLarge')}`;
        const commandChinook = `${Client.client.intlGet(this.guildId, 'commandSyntaxChinook')}`;
        const commandChinookEn = `${Client.client.intlGet('en', 'commandSyntaxChinook')}`;

        const EVENTS = [commandCargo, commandCargoEn, commandHeli, commandHeliEn, commandSmall,
            commandSmallEn, commandLarge, commandLargeEn, commandChinook, commandChinookEn];

        if (command.toLowerCase().startsWith(`${commandEvents}`)) {
            command = command.slice(`${commandEvents}`.length).trim();
        }
        else {
            command = command.slice(`${commandEventsEn}`.length).trim();
        }

        let event = command.replace(/ .*/, '').toLowerCase();
        let number = command.slice(event.length + 1);

        if (event === '') {
            event = 'all';
            number = 5;
        }
        else if (event !== '' && EVENTS.includes(event)) {
            if (number === '') {
                number = 5;
            }
            else {
                number = parseInt(number);
                if (isNaN(number)) {
                    number = 5;
                }
            }
        }
        else if (event !== '' && !EVENTS.includes(event)) {
            number = parseInt(event);
            event = 'all';
            if (isNaN(number)) {
                number = 5;
            }
        }
        else {
            event = 'all';
            number = 5;
        }

        switch (event) {
            case commandCargoEn:
            case commandCargo: {
                event = 'cargo';
            } break;

            case commandHeliEn:
            case commandHeli: {
                event = 'heli';
            } break;

            case commandSmallEn:
            case commandSmall: {
                event = 'small';
            } break;

            case commandLargeEn:
            case commandLarge: {
                event = 'large';
            } break;

            case commandChinookEn:
            case commandChinook: {
                event = 'chinook';
            } break;

            default: {
                event = 'all';
            } break;
        }

        const strings = [];
        let counter = 0;
        for (const e of this.events[event]) {
            if (counter === 5 || counter === number) break;
            strings.push(e);
            counter += 1;
        }

        if (strings.length === 0) {
            return Client.client.intlGet(this.guildId, 'noRegisteredEvents');
        }

        return strings;
    }

    getCommandHeli(isInfoChannel = false) {
        const strings = [];
        for (const patrolHelicopter of this.mapMarkers.patrolHelicopters) {
            if (isInfoChannel) {
                return Client.client.intlGet(this.guildId, 'atLocation', {
                    location: patrolHelicopter.location.string
                });
            }
            else {
                strings.push(Client.client.intlGet(this.guildId, 'patrolHelicopterLocatedAt', {
                    location: patrolHelicopter.location.string
                }));
            }
        }

        if (strings.length === 0) {
            const wasOnMap = this.mapMarkers.timeSincePatrolHelicopterWasOnMap;
            const wasDestroyed = this.mapMarkers.timeSincePatrolHelicopterWasDestroyed;

            if (wasOnMap == null && wasDestroyed === null) {
                return isInfoChannel ? Client.client.intlGet(this.guildId, 'notActive') :
                    Client.client.intlGet(this.guildId, 'patrolHelicopterNotCurrentlyOnMap');
            }
            else if (wasOnMap !== null && wasDestroyed === null) {
                const secondsSince = (new Date() - wasOnMap) / 1000;
                if (isInfoChannel) {
                    const timeSince = Timer.secondsToFullScale(secondsSince, 's');
                    return Client.client.intlGet(this.guildId, 'timeSinceLast', {
                        time: timeSince
                    });
                }
                else {
                    const timeSince = Timer.secondsToFullScale(secondsSince);
                    return Client.client.intlGet(this.guildId, 'timeSincePatrolHelicopterWasOnMap', {
                        time: timeSince
                    });
                }
            }
            else if (wasOnMap !== null && wasDestroyed !== null) {
                if (isInfoChannel) {
                    const timeSinceOnMap = Timer.secondsToFullScale((new Date() - wasOnMap) / 1000, 's');
                    const timeSinceDestroyed = Timer.secondsToFullScale((new Date() - wasDestroyed) / 1000, 's');
                    return Client.client.intlGet(this.guildId, 'timeSinceLastSinceDestroyedShort', {
                        time1: timeSinceOnMap,
                        time2: timeSinceDestroyed,
                        location: this.mapMarkers.patrolHelicopterDestroyedLocation === null ? '' :
                            ` [${this.mapMarkers.patrolHelicopterDestroyedLocation}]`
                    });
                }
                else {
                    const timeSinceOnMap = Timer.secondsToFullScale((new Date() - wasOnMap) / 1000);
                    const timeSinceDestroyed = Timer.secondsToFullScale((new Date() - wasDestroyed) / 1000);
                    return Client.client.intlGet(this.guildId, 'timeSinceLastSinceDestroyedLong', {
                        time1: timeSinceOnMap,
                        time2: timeSinceDestroyed,
                        location: this.mapMarkers.patrolHelicopterDestroyedLocation === null ? '' :
                            ` [${this.mapMarkers.patrolHelicopterDestroyedLocation}]`
                    });
                }
            }
        }

        return strings;
    }

    getCommandLarge(isInfoChannel = false) {
        const strings = [];
        if (this.mapMarkers.crateLargeOilRigTimer) {
            const time = Timer.getTimeLeftOfTimer(this.mapMarkers.crateLargeOilRigTimer);
            if (time) {
                if (isInfoChannel) {
                    return Client.client.intlGet(this.guildId, 'timeUntilUnlocksAt', {
                        time: Timer.getTimeLeftOfTimer(this.mapMarkers.crateLargeOilRigTimer, 's'),
                        location: this.mapMarkers.crateLargeOilRigLocation
                    });
                }
                else {
                    strings.push(Client.client.intlGet(this.guildId, 'timeBeforeCrateAtLargeOilRigUnlocks', {
                        time: time,
                        location: this.mapMarkers.crateLargeOilRigLocation
                    }));
                }
            }
        }

        if (strings.length === 0) {
            if (this.mapMarkers.timeSinceLargeOilRigWasTriggered === null) {
                return isInfoChannel ? Client.client.intlGet(this.guildId, 'noData') :
                    Client.client.intlGet(this.guildId, 'noDataOnLargeOilRig');
            }
            else {
                const secondsSince = (new Date() - this.mapMarkers.timeSinceLargeOilRigWasTriggered) / 1000;
                if (isInfoChannel) {
                    return Client.client.intlGet(this.guildId, 'timeSinceLastEvent', {
                        time: Timer.secondsToFullScale(secondsSince, 's')
                    });
                }
                else {
                    return Client.client.intlGet(this.guildId, 'timeSinceHeavyScientistsOnLarge', {
                        time: Timer.secondsToFullScale(secondsSince)
                    });
                }
            }
        }

        return strings;
    }

    async getCommandLeader(command, callerSteamId) {
        const prefix = this.generalSettings.prefix;
        const commandLeader = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxLeader')}`;
        const commandLeaderEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxLeader')}`;

        if (!this.generalSettings.leaderCommandEnabled) {
            return Client.client.intlGet(this.guildId, 'leaderCommandIsDisabled');
        }

        const instance = Client.client.getInstance(this.guildId);
        if (!Object.keys(instance.serverListLite[this.serverId]).includes(this.team.leaderSteamId)) {
            let names = '';
            for (const player of this.team.players) {
                if (Object.keys(instance.serverListLite[this.serverId]).includes(player.steamId)) {
                    names += `${player.name}, `
                }
            }
            names = names.slice(0, -2);

            return Client.client.intlGet(this.guildId, 'leaderCommandOnlyWorks', {
                name: names
            });
        }

        if (command.toLowerCase() === `${commandLeader}` || command.toLowerCase() === `${commandLeaderEn}`) {
            if (callerSteamId === null) return null;

            if (this.team.leaderSteamId !== callerSteamId) {
                if (this.generalSettings.leaderCommandOnlyForPaired) {
                    if (!Object.keys(instance.serverListLite[this.serverId]).includes(callerSteamId)) {
                        return Client.client.intlGet(this.guildId, 'youAreNotPairedWithServer');
                    }
                }

                if (this.team.leaderSteamId === this.playerId) {
                    await this.team.changeLeadership(callerSteamId);
                }
                else {
                    this.leaderRustPlusInstance.promoteToLeaderAsync(callerSteamId);
                }

                const player = this.team.getPlayer(callerSteamId);
                return Client.client.intlGet(this.guildId, 'leaderTransferred', {
                    name: player.name
                });
            }
            else {
                return Client.client.intlGet(this.guildId, 'youAreAlreadyLeader');
            }
        }
        else if (command.toLowerCase().startsWith(`${commandLeader} `) ||
            command.toLowerCase().startsWith(`${commandLeaderEn} `)) {
            let name = null;
            if (command.toLowerCase().startsWith(`${commandLeader} `)) {
                name = command.slice(`${commandLeader} `.length).trim();
            }
            else {
                name = command.slice(`${commandLeaderEn} `.length).trim();
            }

            for (const player of this.team.players) {
                if (player.name.includes(name)) {
                    if (this.team.leaderSteamId === player.steamId) {
                        return Client.client.intlGet(this.guildId, 'leaderAlreadyLeader', {
                            name: player.name
                        });
                    }
                    else {
                        if (this.generalSettings.leaderCommandOnlyForPaired) {
                            if (!Object.keys(instance.serverListLite[this.serverId]).includes(player.steamId)) {
                                return Client.client.intlGet(this.guildId, 'playerNotPairedWithServer', {
                                    name: player.name
                                });
                            }
                        }

                        if (this.team.leaderSteamId === this.playerId) {
                            await this.team.changeLeadership(player.steamId);
                        }
                        else {
                            this.leaderRustPlusInstance.promoteToLeaderAsync(player.steamId);
                        }

                        return Client.client.intlGet(this.guildId, 'leaderTransferred', {
                            name: player.name
                        });
                    }
                }
            }

            return Client.client.intlGet(this.guildId, 'couldNotIdentifyMember', {
                name: name
            });
        }

        return null;
    }

    async getCommandMarker(command, callerSteamId) {
        const prefix = this.generalSettings.prefix;
        const commandMarker = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxMarker')}`;
        const commandMarkerEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxMarker')}`;
        const commandMarkers = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxMarkers')}`;
        const commandMarkersEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxMarkers')}`;
        const commandAdd = `${Client.client.intlGet(this.guildId, 'commandSyntaxAdd')}`;
        const commandAddEn = `${Client.client.intlGet('en', 'commandSyntaxAdd')}`;
        const commandRemove = `${Client.client.intlGet(this.guildId, 'commandSyntaxRemove')}`;
        const commandRemoveEn = `${Client.client.intlGet('en', 'commandSyntaxRemove')}`;

        if (command.toLowerCase() === `${commandMarkers}` || command.toLowerCase() === `${commandMarkersEn}`) {
            let str = '';
            for (const name in this.markers) str += `${name} [${this.markers[name].location}], `;

            return str !== '' ? str.slice(0, -2) : Client.client.intlGet(this.guildId, 'noRegisteredMarkers');
        }

        if (command.toLowerCase().startsWith(`${commandMarker} `)) {
            command = command.slice(`${commandMarker} `.length).trim();
        }
        else {
            command = command.slice(`${commandMarkerEn} `.length).trim();
        }
        const subcommand = command.replace(/ .*/, '');
        const name = command.slice(subcommand.length + 1);

        switch (subcommand.toLowerCase()) {
            case commandAddEn:
            case commandAdd: {
                if (name.startsWith(commandAdd) || name.startsWith(commandRemove)) return null;
                if (name.startsWith(commandAddEn) || name.startsWith(commandRemoveEn)) return null;
                if (name === '') return null;

                const teamInfo = await this.getTeamInfoAsync();
                if (!(await this.isResponseValid(teamInfo))) return null;

                for (const player of teamInfo.teamInfo.members) {
                    if (player.steamId.toString() === callerSteamId) {
                        const instance = Client.client.getInstance(this.guildId);
                        const location = Map.getPos(player.x, player.y, this.info.correctedMapSize, this);
                        instance.serverList[this.serverId].markers[name] =
                            { x: player.x, y: player.y, location: location.location };
                        Client.client.setInstance(this.guildId, instance);
                        this.markers[name] = { x: player.x, y: player.y, location: location.location };

                        return Client.client.intlGet(this.guildId, 'markerAdded', {
                            name: name,
                            location: location.location
                        });
                    }
                }
            } break;

            case commandRemoveEn:
            case commandRemove: {
                const instance = Client.client.getInstance(this.guildId);

                if (name in this.markers) {
                    const location = this.markers[name].location;
                    delete this.markers[name];
                    delete instance.serverList[this.serverId].markers[name];
                    Client.client.setInstance(this.guildId, instance);

                    return Client.client.intlGet(this.guildId, 'markerRemoved', {
                        name: name,
                        location: location
                    });
                }
                return Client.client.intlGet(this.guildId, 'markerDoesNotExist', {
                    name: name
                });
            } break;

            default: {
                if (!(command in this.markers)) {
                    return Client.client.intlGet(this.guildId, 'markerDoesNotExist', {
                        name: command
                    });
                }

                const teamInfo = await this.getTeamInfoAsync();
                if (!(await this.isResponseValid(teamInfo))) return null;

                for (const player of teamInfo.teamInfo.members) {
                    if (player.steamId.toString() === callerSteamId) {
                        const direction = Map.getAngleBetweenPoints(player.x, player.y, this.markers[command].x,
                            this.markers[command].y);
                        const distance = Math.floor(Map.getDistance(player.x, player.y, this.markers[command].x,
                            this.markers[command].y));
                        console.log(this.markers[command])

                        return Client.client.intlGet(this.guildId, 'markerLocation', {
                            name: command,
                            location: this.markers[command].location,
                            distance: distance,
                            player: player.name,
                            direction: direction
                        });
                    }
                }
            } break;
        }

        return null;
    }

    async getCommandTracker(command) {
        const prefix = this.generalSettings.prefix;
        const commandTracker = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxTracker')}`;
        const commandTrackerEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxTracker')}`;
        const commandCreate = Client.client.intlGet(this.guildId, 'commandSyntaxCreate');
        const commandCreateEn = Client.client.intlGet('en', 'commandSyntaxCreate');
        const commandAdd = Client.client.intlGet(this.guildId, 'commandSyntaxAdd');
        const commandAddEn = Client.client.intlGet('en', 'commandSyntaxAdd');

        if (command.toLowerCase().startsWith(`${commandTracker} `)) {
            command = command.slice(`${commandTracker} `.length).trim();
        }
        else {
            command = command.slice(`${commandTrackerEn} `.length).trim();
        }

        const args = command.split(/\s+/);
        const subcommand = args[0] ? args[0].toLowerCase() : '';

        if (subcommand === commandCreate.toLowerCase() || subcommand === commandCreateEn.toLowerCase()) {
            if (args.length < 3) {
                return Client.client.intlGet(this.guildId, 'trackerUsage');
            }

            const name = args[1];
            const gridString = args[2].toUpperCase();

            if (!this.info || !this.info.mapSize) return null;

            const bounds = Map.getGridCellBounds(gridString, this.info.mapSize);
            if (!bounds) {
                return Client.client.intlGet(this.guildId, 'trackerInvalidGrid', { grid: gridString });
            }

            const instance = Client.client.getInstance(this.guildId);
            const serverId = this.serverId;
            const server = instance.serverList[serverId];
            if (!server) return null;

            const trackerId = Client.client.findAvailableTrackerId(this.guildId);

            /* Crop the grid cell from the map */
            let gridImage = null;
            if (this.map) {
                const savePath = Path.join(__dirname, '..', '..',
                    `maps/${this.guildId}_tracker_${trackerId}.png`);
                try {
                    gridImage = await this.map.cropGridCell(gridString, savePath);
                }
                catch (e) {
                    this.log(Client.client.intlGet(null, 'warningCap'),
                        `Failed to crop grid cell: ${e.message}`);
                }
            }

            instance.trackers[trackerId] = {
                name: name,
                serverId: serverId,
                battlemetricsId: server.battlemetricsId,
                title: server.title,
                img: server.img,
                clanTag: '',
                everyone: false,
                inGame: true,
                players: [],
                messageId: null,
                gridLocation: gridString,
                gridImage: gridImage
            };
            Client.client.setInstance(this.guildId, instance);

            await DiscordMessages.sendTrackerMessage(this.guildId, trackerId);

            return Client.client.intlGet(this.guildId, 'trackerCreated', { trackerId: trackerId });
        }

        if (subcommand === commandAdd.toLowerCase() || subcommand === commandAddEn.toLowerCase()) {
            if (args.length < 3) {
                return Client.client.intlGet(this.guildId, 'trackerAddUsage');
            }

            const trackerName = args[1];
            const steamId = args[2];

            if (steamId.length !== Constants.STEAMID64_LENGTH || !/^\d+$/.test(steamId)) {
                return Client.client.intlGet(this.guildId, 'trackerAddInvalidSteamId');
            }

            const instance = Client.client.getInstance(this.guildId);

            /* Find tracker by name (case-insensitive) or by ID */
            let trackerId = null;
            for (const [id, tracker] of Object.entries(instance.trackers)) {
                if (tracker.name.toLowerCase() === trackerName.toLowerCase() || id === trackerName) {
                    trackerId = id;
                    break;
                }
            }

            if (!trackerId) {
                return Client.client.intlGet(this.guildId, 'trackerIdNotFound', { trackerId: trackerName });
            }

            const tracker = instance.trackers[trackerId];

            /* Check if player already in tracker */
            if (tracker.players.some(e => e.steamId === steamId)) {
                return Client.client.intlGet(this.guildId, 'trackerAddAlreadyExists', { steamId: steamId });
            }

            /* Resolve player name from Steam */
            let playerName = await Scrape.scrapeSteamProfileName(Client.client, steamId);
            if (!playerName) playerName = steamId;

            if (tracker.clanTag !== '') {
                playerName = `${tracker.clanTag} ${playerName}`;
            }

            /* Try to resolve BM playerId */
            let playerId = null;
            const bmInstance = Client.client.battlemetricsInstances[tracker.battlemetricsId];
            if (bmInstance) {
                const nameLower = playerName.toLowerCase();
                playerId = Object.keys(bmInstance.players)
                    .find(e => bmInstance.players[e]['name'] === playerName);
                if (!playerId) {
                    playerId = Object.keys(bmInstance.players)
                        .find(e => bmInstance.players[e]['name'].toLowerCase() === nameLower);
                }
                if (!playerId) playerId = null;
            }

            tracker.players.push({
                name: playerName,
                steamId: steamId,
                playerId: playerId
            });
            Client.client.setInstance(this.guildId, instance);

            /* Trigger raid analysis for the newly added player (async, non-blocking) */
            BattlemetricsHandler.refreshRaidAnalysis(Client.client, this.guildId, trackerId)
                .catch(() => { /* Silently ignore analysis errors on add */ });

            await DiscordMessages.sendTrackerMessage(this.guildId, trackerId);

            return Client.client.intlGet(this.guildId, 'trackerAddSuccess', {
                name: playerName,
                tracker: tracker.name
            });
        }

        return Client.client.intlGet(this.guildId, 'trackerUsage');
    }

    getCommandMarket(command) {
        const instance = Client.client.getInstance(this.guildId);
        const prefix = this.generalSettings.prefix;
        const commandMarket = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxMarket')}`;
        const commandMarketEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxMarket')}`;
        const commandSearch = `${Client.client.intlGet(this.guildId, 'commandSyntaxSearch')}`;
        const commandSearchEn = `${Client.client.intlGet('en', 'commandSyntaxSearch')}`;
        const commandSub = `${Client.client.intlGet(this.guildId, 'commandSyntaxSubscribe')}`;
        const commandSubEn = `${Client.client.intlGet('en', 'commandSyntaxSubscribe')}`;
        const commandUnsub = `${Client.client.intlGet(this.guildId, 'commandSyntaxUnsubscribe')}`;
        const commandUnsubEn = `${Client.client.intlGet('en', 'commandSyntaxUnsubscribe')}`;
        const commandList = `${Client.client.intlGet(this.guildId, 'commandSyntaxList')}`;
        const commandListEn = `${Client.client.intlGet('en', 'commandSyntaxList')}`;

        if (command.toLowerCase().startsWith(`${commandMarket} `)) {
            command = command.slice(`${commandMarket} `.length).trim();
        }
        else {
            command = command.slice(`${commandMarketEn} `.length).trim();
        }
        const subcommand = command.replace(/ .*/, '');
        command = command.slice(subcommand.length + 1);

        const orderType = command.replace(/ .*/, '');
        const name = command.slice(orderType.length + 1);

        switch (subcommand) {
            case commandSearchEn:
            case commandSearch: {
                if (!['all', 'buy', 'sell'].includes(orderType)) {
                    return Client.client.intlGet(this.guildId, 'notAValidOrderType', {
                        order: orderType
                    });
                }

                const itemId = Client.client.items.getClosestItemIdByName(name);
                if (itemId === null) {
                    return Client.client.intlGet(this.guildId, 'noItemWithNameFound', {
                        name: name
                    });
                }

                const locations = [];
                for (const vendingMachine of this.mapMarkers.vendingMachines) {
                    if (!vendingMachine.hasOwnProperty('sellOrders')) continue;

                    for (const order of vendingMachine.sellOrders) {
                        if (order.amountInStock === 0) continue;

                        const orderItemId =
                            (Object.keys(Client.client.items.items).includes(order.itemId.toString())) ?
                                order.itemId : null;
                        const orderCurrencyId =
                            (Object.keys(Client.client.items.items).includes(order.currencyId.toString())) ?
                                order.currencyId : null;

                        if ((orderType === 'all' &&
                            (orderItemId === parseInt(itemId) || orderCurrencyId === parseInt(itemId))) ||
                            (orderType === 'buy' && orderCurrencyId === parseInt(itemId)) ||
                            (orderType === 'sell' && orderItemId === parseInt(itemId))) {
                            if (locations.includes(vendingMachine.location.location)) continue;
                            locations.push(vendingMachine.location.location);
                        }
                    }
                }

                if (locations.length === 0) {
                    return Client.client.intlGet(this.guildId, 'noItemFound');
                }

                return locations.join(', ');
            } break;

            case commandSubEn:
            case commandSub: {
                if (!['all', 'buy', 'sell'].includes(orderType)) {
                    return Client.client.intlGet(this.guildId, 'notAValidOrderType', {
                        order: orderType
                    });
                }

                const itemId = Client.client.items.getClosestItemIdByName(name);
                if (itemId === null) {
                    return Client.client.intlGet(this.guildId, 'noItemWithNameFound', {
                        name: name
                    });
                }
                const itemName = Client.client.items.getName(itemId);


                if (instance.marketSubscriptionList[orderType].includes(itemId)) {
                    return Client.client.intlGet(this.guildId, 'alreadySubscribedToItem', {
                        name: itemName
                    });
                }
                else {
                    instance.marketSubscriptionList[orderType].push(itemId);
                    this.firstPollItems[orderType].push(itemId);
                    Client.client.setInstance(this.guildId, instance);

                    return Client.client.intlGet(this.guildId, 'justSubscribedToItem', {
                        name: itemName
                    });
                }
            } break;

            case commandUnsubEn:
            case commandUnsub: {
                if (!['all', 'buy', 'sell'].includes(orderType)) {
                    return Client.client.intlGet(this.guildId, 'notAValidOrderType', {
                        order: orderType
                    });
                }

                const itemId = Client.client.items.getClosestItemIdByName(name);
                if (itemId === null) {
                    return Client.client.intlGet(this.guildId, 'noItemWithNameFound', {
                        name: name
                    });
                }
                const itemName = Client.client.items.getName(itemId);

                if (instance.marketSubscriptionList[orderType].includes(itemId)) {
                    instance.marketSubscriptionList[orderType] =
                        instance.marketSubscriptionList[orderType].filter(e => e !== itemId);
                    Client.client.setInstance(this.guildId, instance);

                    return Client.client.intlGet(this.guildId, 'removedSubscribeItem', {
                        name: itemName
                    });
                }
                else {
                    return Client.client.intlGet(this.guildId, 'notExistInSubscription', {
                        name: itemName
                    });
                }
            } break;

            case commandListEn:
            case commandList: {
                const names = { all: '', buy: '', sell: '' };
                for (const [ot, itemIds] of Object.entries(instance.marketSubscriptionList)) {
                    let counter = 0;
                    for (const itemId of itemIds) {
                        if (counter === 0) names[ot] += `${Client.client.intlGet(this.guildId, ot)}: `;
                        names[ot] += `${Client.client.items.getName(itemId)} (${itemId}), `;
                        counter += 1;
                    }
                    if (counter !== 0) names[ot] = names[ot].slice(0, -2);
                }

                if (names.all === '' && names.buy === '' && names.sell === '') {
                    return Client.client.intlGet(this.guildId, 'subscriptionListEmpty');
                }

                let str = '';
                for (const [ot, otString] of Object.entries(names)) {
                    str += otString;
                }

                return str;
            } break;

            default: {
                return null;
            } break;
        }
    }

    getCommandMute(command) {
        const instance = Client.client.getInstance(this.guildId);
        const prefix = this.generalSettings.prefix;

        /* Clear any existing auto-unmute timeout */
        if (this.muteUnmuteTimeout) {
            clearTimeout(this.muteUnmuteTimeout);
            this.muteUnmuteTimeout = null;
        }

        instance.generalSettings.muteInGameBotMessages = true;
        this.generalSettings.muteInGameBotMessages = true;
        Client.client.setInstance(this.guildId, instance);

        /* Check if a time parameter was provided */
        if (command) {
            const commandMute = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxMute')}`;
            const commandMuteEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxMute')}`;
            const commandSilent = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxSilent')}`;
            const commandSilentEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxSilent')}`;

            let timeStr = null;
            const lowerCmd = command.toLowerCase();
            if (lowerCmd.startsWith(`${commandMute} `)) {
                timeStr = command.slice(`${commandMute} `.length).trim();
            } else if (lowerCmd.startsWith(`${commandMuteEn} `)) {
                timeStr = command.slice(`${commandMuteEn} `.length).trim();
            } else if (lowerCmd.startsWith(`${commandSilent} `)) {
                timeStr = command.slice(`${commandSilent} `.length).trim();
            } else if (lowerCmd.startsWith(`${commandSilentEn} `)) {
                timeStr = command.slice(`${commandSilentEn} `.length).trim();
            }

            if (timeStr) {
                const totalSeconds = Timer.getSecondsFromStringTime(timeStr);
                if (totalSeconds !== null && totalSeconds > 0) {
                    const timeFormatted = Timer.secondsToFullScale(totalSeconds);
                    this.muteUnmuteTimeout = setTimeout(() => {
                        this.getCommandUnmute();
                        this.sendInGameMessage(
                            Client.client.intlGet(this.guildId, 'inGameBotMessagesUnmuted'));
                    }, totalSeconds * 1000);

                    return Client.client.intlGet(this.guildId, 'inGameBotMessagesMutedTime', {
                        time: timeFormatted
                    });
                }
            }
        }

        return Client.client.intlGet(this.guildId, 'inGameBotMessagesMuted');
    }

    getCommandNote(command) {
        const instance = Client.client.getInstance(this.guildId);
        const prefix = this.generalSettings.prefix;
        const commandNote = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxNote')}`;
        const commandNoteEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxNote')}`;
        const commandNotes = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxNotes')}`;
        const commandNotesEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxNotes')}`;
        const commandAdd = `${Client.client.intlGet(this.guildId, 'commandSyntaxAdd')}`;
        const commandAddEn = `${Client.client.intlGet('en', 'commandSyntaxAdd')}`;
        const commandRemove = `${Client.client.intlGet(this.guildId, 'commandSyntaxRemove')}`;
        const commandRemoveEn = `${Client.client.intlGet('en', 'commandSyntaxRemove')}`;

        if (command.toLowerCase() === `${commandNotes}` || command.toLowerCase() === `${commandNotesEn}`) {
            if (Object.keys(instance.serverList[this.serverId].notes).length === 0) {
                return Client.client.intlGet(this.guildId, 'noSavedNotes');
            }

            const strings = [];
            for (const [id, note] of Object.entries(instance.serverList[this.serverId].notes)) {
                strings.push(`${id}: ${note}`);
            }
            return strings;
        }

        if (command.toLowerCase().startsWith(`${commandNote} `)) {
            command = command.slice(`${commandNote} `.length).trim();
        }
        else {
            command = command.slice(`${commandNoteEn} `.length).trim();
        }
        const subcommand = command.replace(/ .*/, '');
        const rest = command.slice(subcommand.length + 1);

        switch (subcommand.toLowerCase()) {
            case commandAddEn:
            case commandAdd: {
                let index = 0;
                while (Object.keys(instance.serverList[this.serverId].notes).map(Number).includes(index)) {
                    index += 1;
                }

                instance.serverList[this.serverId].notes[index] = `${rest}`;
                Client.client.setInstance(this.guildId, instance);
                return Client.client.intlGet(this.guildId, 'noteSaved');
            } break;

            case commandRemoveEn:
            case commandRemove: {
                const id = parseInt(rest.trim());

                if (!isNaN(id)) {
                    if (!Object.keys(instance.serverList[this.serverId].notes).map(Number).includes(id)) {
                        return Client.client.intlGet(this.guildId, 'noteIdDoesNotExist', { id: id });
                    }

                    delete instance.serverList[this.serverId].notes[id];
                    Client.client.setInstance(this.guildId, instance);
                    return Client.client.intlGet(this.guildId, 'noteIdWasRemoved', { id: id });
                }
                else {
                    return Client.client.intlGet(this.guildId, 'noteIdInvalid');
                }
            } break;

            default: {
                return null;
            } break;
        }
    }

    getCommandOffline() {
        let string = '';
        let counter = 0;
        for (const player of this.team.players) {
            if (!player.isOnline) {
                string += `${player.name}, `;
                counter += 1;
            }
        }
        const amount = `(${counter}/${this.team.players.length}) `;

        return string !== '' ? `${amount}${string.slice(0, -2)}.` :
            `${amount}${Client.client.intlGet(this.guildId, 'noOneIsOffline')}`;
    }

    getCommandOnline() {
        let string = '';
        let counter = 0;
        for (const player of this.team.players) {
            if (player.isOnline) {
                string += `${player.name}, `;
                counter += 1;
            }
        }
        const amount = `(${counter}/${this.team.players.length}) `;

        return string !== '' ? `${amount}${string.slice(0, -2)}.` :
            `${amount}${Client.client.intlGet(this.guildId, 'noOneIsOnline')}`;
    }

    getCommandPlayer(command) {
        const instance = Client.client.getInstance(this.guildId);
        const battlemetricsId = instance.serverList[this.serverId].battlemetricsId;
        const prefix = this.generalSettings.prefix;
        const commandPlayer = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxPlayer')}`;
        const commandPlayerEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxPlayer')}`;
        const commandPlayers = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxPlayers')}`;
        const commandPlayersEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxPlayers')}`;

        const bmInstance = Client.client.battlemetricsInstances[battlemetricsId];

        if (!bmInstance || !bmInstance.lastUpdateSuccessful) {
            return Client.client.intlGet(this.guildId, 'battlemetricsInstanceCouldNotBeFound', {
                id: battlemetricsId
            });
        }

        let foundPlayers = [];
        if (command.toLowerCase() === `${commandPlayers}` || command.toLowerCase() === `${commandPlayersEn}`) {
            foundPlayers = bmInstance.getOnlinePlayerIdsOrderedByTime();
            if (foundPlayers.length === 0) {
                return Client.client.intlGet(this.guildId, 'couldNotFindAnyPlayers');
            }
        }
        else if (command.toLowerCase().startsWith(`${commandPlayer} `) ||
            command.toLowerCase().startsWith(`${commandPlayerEn} `)) {

            let name = null;
            if (command.toLowerCase().startsWith(`${commandPlayer}`)) {
                name = command.slice(`${commandPlayer} `.length).trim();
            }
            else {
                name = command.slice(`${commandPlayerEn} `.length).trim();
            }

            for (const playerId of bmInstance.getOnlinePlayerIdsOrderedByTime()) {
                if (bmInstance.players[playerId]['name'].includes(name)) foundPlayers.push(playerId);
            }

            if (foundPlayers.length === 0) {
                return Client.client.intlGet(this.guildId, 'couldNotFindPlayer', {
                    name: name
                });
            }
        }
        else {
            return null;
        }

        const trademark = this.generalSettings.trademark;
        const trademarkString = (trademark === 'NOT SHOWING') ? '' : `${trademark} | `;
        const messageMaxLength = Constants.MAX_LENGTH_TEAM_MESSAGE - trademarkString.length;
        const leftLength = `...xxx ${Client.client.intlGet(this.guildId, 'more')}.`.length;

        let string = '';
        let playerIndex = 0;
        for (const playerId of foundPlayers) {
            const time = bmInstance.getOnlineTime(playerId);
            const playerString = `${bmInstance.players[playerId]['name']} [${time[1]}], `;

            if ((string.length + playerString.length + leftLength) < messageMaxLength) {
                string += playerString;
            }
            else if ((string.length + playerString.length + leftLength) > messageMaxLength) {
                break;
            }

            playerIndex += 1;
        }

        if (string !== '') {
            string = string.slice(0, -2);

            if (playerIndex < foundPlayers.length) {
                return Client.client.intlGet(this.guildId, 'morePlayers', {
                    players: string,
                    number: foundPlayers.length - playerIndex
                });
            }
            else {
                return `${string}.`;
            }
        }

        return null;
    }

    getCommandPop(isInfoChannel = false) {
        if (isInfoChannel) {
            return `${this.info.players}${this.info.isQueue() ? `(${this.info.queuedPlayers})` : ''}` +
                `/${this.info.maxPlayers}`;
        }
        else {
            const string = Client.client.intlGet(this.guildId, 'populationPlayers', {
                current: this.info.players,
                max: this.info.maxPlayers
            });
            const queuedPlayers = this.info.isQueue() ?
                ` ${Client.client.intlGet(this.guildId, 'populationQueue', { number: this.info.queuedPlayers })}` : '';

            return `${string}${queuedPlayers}`;
        }
    }

    async getCommandProx(command, callerSteamId) {
        const caller = this.team.getPlayer(callerSteamId);
        const prefix = this.generalSettings.prefix;
        const commandProx = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxProx')}`;
        const commandProxEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxProx')}`;

        if ((command.toLowerCase() !== `${commandProx}` && !command.toLowerCase().startsWith(`${commandProx} `)) &&
            (command.toLowerCase() !== `${commandProxEn}` && !command.toLowerCase().startsWith(`${commandProxEn} `))) {
            return null;
        }

        const teamInfo = await this.getTeamInfoAsync();
        if (!(await this.isResponseValid(teamInfo))) return null;
        TeamHandler.handler(this, Client.client, teamInfo.teamInfo);
        this.team.updateTeam(teamInfo.teamInfo);

        if (command.toLowerCase() === `${commandProx}` || command.toLowerCase() === `${commandProxEn}`) {
            const closestPlayers = [];
            let players = [...this.team.players].filter(e => e.steamId !== callerSteamId && e.isAlive === true);
            if (players.length === 0) {
                return Client.client.intlGet(this.guildId, 'onlyOneInTeam');
            }

            for (let i = 0; i < 3; i++) {
                if (players.length > 0) {
                    const player = players.reduce(function (prev, curr) {
                        if (Map.getDistance(prev.x, prev.y, caller.x, caller.y) <
                            Map.getDistance(curr.x, curr.y, caller.x, caller.y)) {
                            return prev;
                        }
                        else {
                            return curr;
                        }
                    });
                    closestPlayers.push(player);
                    players = players.filter(e => e.steamId !== player.steamId);
                }
            }

            let string = '';
            for (const player of closestPlayers) {
                const distance = Math.floor(Map.getDistance(player.x, player.y, caller.x, caller.y));
                string += `${player.name} (${distance}m [${player.pos.location}]), `;
            }

            return string === '' ? Client.client.intlGet(this.guildId, 'allTeammatesAreDead') :
                `${string.slice(0, -2)}.`
        }

        let memberName = null;
        if (command.toLowerCase().startsWith(`${commandProx}`)) {
            memberName = command.slice(`${commandProx} `.length).trim();
        }
        else {
            memberName = command.slice(`${commandProxEn} `.length).trim();
        }

        for (const player of this.team.players) {
            if (player.name.includes(memberName)) {
                const distance = Math.floor(Map.getDistance(caller.x, caller.y, player.x, player.y));
                const direction = Map.getAngleBetweenPoints(caller.x, caller.y, player.x, player.y);
                return Client.client.intlGet(this.guildId, 'proxLocation', {
                    name: player.name,
                    distance: distance,
                    caller: caller.name,
                    direction: direction,
                    location: player.pos.location
                });
            }
        }

        return Client.client.intlGet(this.guildId, 'couldNotIdentifyMember', {
            name: memberName
        });
    }

    getCommandRecycle(command) {
        const prefix = this.generalSettings.prefix;
        const commandRecycle = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxRecycle')}`;
        const commandRecycleEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxRecycle')}`;

        if (command.toLowerCase().startsWith(`${commandRecycle} `)) {
            command = command.slice(`${commandRecycle} `.length).trim();
        }
        else {
            command = command.slice(`${commandRecycleEn} `.length).trim();
        }

        const words = command.split(' ');
        const lastWord = words[words.length - 1];
        const lastWordLength = lastWord.length;
        const restString = command.slice(0, -(lastWordLength)).trim();

        let itemSearchName = null, itemSearchQuantity = null;
        if (isNaN(lastWord)) {
            itemSearchName = command;
            itemSearchQuantity = 1;
        }
        else {
            itemSearchName = restString;
            itemSearchQuantity = parseInt(lastWord);
        }

        const item = Client.client.items.getClosestItemIdByName(itemSearchName)
        if (item === null || itemSearchName === '') {
            const str = Client.client.intlGet(this.guildId, 'noItemWithNameFound', {
                name: itemSearchName
            });
            return str;
        }

        const itemId = item;
        const itemName = Client.client.items.getName(itemId);
        const quantity = itemSearchQuantity;

        const recycleDetails = Client.client.rustlabs.getRecycleDetailsById(itemId);
        if (recycleDetails === null) {
            const str = Client.client.intlGet(this.guildId, 'couldNotFindRecycleDetails', {
                name: itemName
            });
            return str;
        }

        const recycleData = Client.client.rustlabs.getRecycleDataFromArray([
            { itemId: recycleDetails[0], quantity: quantity, itemIsBlueprint: false }
        ]);

        let str = `${itemName}: `;
        for (const item of recycleData['recycler']) {
            str += `${Client.client.items.getName(item.itemId)} x${item.quantity}, `;
        }
        str = str.slice(0, -2);

        return str;
    }

    getCommandResearch(command) {
        const prefix = this.generalSettings.prefix;
        const commandResearch = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxResearch')}`;
        const commandResearchEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxResearch')}`;

        if (command.toLowerCase().startsWith(`${commandResearch} `)) {
            command = command.slice(`${commandResearch} `.length).trim();
        }
        else {
            command = command.slice(`${commandResearchEn} `.length).trim();
        }
        const itemResearchName = command;

        const item = Client.client.items.getClosestItemIdByName(itemResearchName)
        if (item === null || itemResearchName === '') {
            const str = Client.client.intlGet(this.guildId, 'noItemWithNameFound', {
                name: itemResearchName
            });
            return str;
        }

        const itemId = item;
        const itemName = Client.client.items.getName(itemId);

        const researchDetails = Client.client.rustlabs.getResearchDetailsById(itemId);
        if (researchDetails === null) {
            const str = Client.client.intlGet(this.guildId, 'couldNotFindResearchDetails', {
                name: itemName
            });
            return str;
        }



        let str = `${itemName}: `;
        if (researchDetails[2].researchTable !== null) {
            const researchTable = `${Client.client.intlGet(this.guildId, 'researchTable')}`;
            const scrap = `${researchDetails[2].researchTable}`;
            str += `${researchTable} (${scrap})`
        }
        if (researchDetails[2].workbench !== null) {
            const type = `${Client.client.items.getName(researchDetails[2].workbench.type)}`;
            const scrap = researchDetails[2].workbench.scrap;
            const totalScrap = researchDetails[2].workbench.totalScrap;
            str += `, ${type} (${scrap} (${totalScrap}))`;
        }
        str += '.';

        return str;
    }

    async getCommandSend(command, callerName) {
        const credentials = InstanceUtils.readCredentialsFile(this.guildId);
        const prefix = this.generalSettings.prefix;
        const commandSend = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxSend')}`;
        const commandSendEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxSend')}`;

        if (command.toLowerCase().startsWith(`${commandSend} `)) {
            command = command.slice(`${commandSend} `.length).trim();
        }
        else {
            command = command.slice(`${commandSendEn} `.length).trim();
        }
        const name = command.replace(/ .*/, '');
        const message = command.slice(name.length + 1).trim();

        if (name === '' || message === '') {
            return Client.client.intlGet(this.guildId, 'missingArguments');
        }

        for (const player of this.team.players) {
            if (player.name.includes(name)) {
                if (!(player.steamId in credentials)) {
                    return Client.client.intlGet(this.guildId, 'userNotRegistered', {
                        user: player.name
                    });
                }

                const discordUserId = credentials[player.steamId].discord_user_id;
                const user = await DiscordTools.getUserById(this.guildId, discordUserId);

                const content = {
                    embeds: [DiscordEmbeds.getUserSendEmbed(this.guildId, this.serverId, callerName, message)]
                }

                if (user) {
                    await Client.client.messageSend(user, content);
                    return Client.client.intlGet(this.guildId, 'messageWasSent');
                }

                return Client.client.intlGet(this.guildId, 'couldNotFindUser', {
                    userId: discordUserId
                });
            }
        }

        return Client.client.intlGet(this.guildId, 'couldNotIdentifyMember', {
            name: name
        });
    }

    getCommandSmall(isInfoChannel = false) {
        const strings = [];
        if (this.mapMarkers.crateSmallOilRigTimer) {
            const time = Timer.getTimeLeftOfTimer(this.mapMarkers.crateSmallOilRigTimer);
            if (time) {
                if (isInfoChannel) {
                    return Client.client.intlGet(this.guildId, 'timeUntilUnlocksAt', {
                        time: Timer.getTimeLeftOfTimer(this.mapMarkers.crateSmallOilRigTimer, 's'),
                        location: this.mapMarkers.crateSmallOilRigLocation
                    });
                }
                else {
                    strings.push(Client.client.intlGet(this.guildId, 'timeBeforeCrateAtSmallOilRigUnlocks', {
                        time: time,
                        location: this.mapMarkers.crateSmallOilRigLocation
                    }));
                }
            }
        }

        if (strings.length === 0) {
            if (this.mapMarkers.timeSinceSmallOilRigWasTriggered === null) {
                return isInfoChannel ? Client.client.intlGet(this.guildId, 'noData') :
                    Client.client.intlGet(this.guildId, 'noDataOnSmallOilRig');
            }
            else {
                const secondsSince = (new Date() - this.mapMarkers.timeSinceSmallOilRigWasTriggered) / 1000;
                if (isInfoChannel) {
                    return Client.client.intlGet(this.guildId, 'timeSinceLastEvent', {
                        time: Timer.secondsToFullScale(secondsSince, 's')
                    });
                }
                else {
                    return Client.client.intlGet(this.guildId, 'timeSinceHeavyScientistsOnSmall', {
                        time: Timer.secondsToFullScale(secondsSince)
                    });
                }
            }
        }

        return strings;
    }

    getCommandStack(command) {
        const prefix = this.generalSettings.prefix;
        const commandStack = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxStack')}`;
        const commandStackEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxStack')}`;

        if (command.toLowerCase().startsWith(`${commandStack} `)) {
            command = command.slice(`${commandStack} `.length).trim();
        }
        else {
            command = command.slice(`${commandStackEn} `.length).trim();
        }

        const itemId = Client.client.items.getClosestItemIdByName(command);
        if (itemId === null) {
            return Client.client.intlGet(this.guildId, 'noItemWithNameFound', {
                name: command
            });
        }

        const itemName = Client.client.items.getName(itemId);
        const stackDetails = Client.client.rustlabs.getStackDetailsById(itemId);
        if (stackDetails === null) {
            return Client.client.intlGet(this.guildId, 'couldNotFindStackDetails', {
                name: itemName
            });
        }

        const quantity = stackDetails[2].quantity;

        return Client.client.intlGet(this.guildId, 'stackSizeOfItem', {
            item: itemName,
            quantity: quantity
        });
    }

    getCommandSteamId(command, callerSteamId, callerName) {
        const prefix = this.generalSettings.prefix;
        const commandSteamid = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxSteamid')}`;
        const commandSteamidEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxSteamid')}`;

        if (command.toLowerCase() === `${commandSteamid}` || command.toLowerCase() === `${commandSteamidEn}`) {
            if (callerSteamId === null || callerName === null) return null;

            return `${callerName}: ${callerSteamId}`;
        }
        else if (command.toLowerCase().startsWith(`${commandSteamid} `) ||
            command.toLowerCase().startsWith(`${commandSteamidEn} `)) {
            let name = null;
            if (command.toLowerCase().startsWith(`${commandSteamid} `)) {
                name = command.slice(`${commandSteamid} `.length).trim();
            }
            else {
                name = command.slice(`${commandSteamidEn} `.length).trim();
            }

            for (const player of this.team.players) {
                if (player.name.includes(name)) {
                    return `${player.name}: ${player.steamId}`;
                }
            }

            return Client.client.intlGet(this.guildId, 'couldNotIdentifyMember', {
                name: name
            });
        }

        return null;
    }

    getCommandTeam() {
        let string = '';
        for (const player of this.team.players) {
            string += `${player.name}, `;
        }

        return string !== '' ? `${string.slice(0, -2)}.` : null;
    }

    async getCommandLocate(command, callerSteamId) {
        const prefix = this.generalSettings.prefix;
        const commandLocate = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxLocate')}`;
        const commandLocateEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxLocate')}`;
        const commandLoc = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxLoc')}`;
        const commandLocEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxLoc')}`;

        let name = null;
        if (command.toLowerCase().startsWith(`${commandLocate} `)) {
            name = command.slice(`${commandLocate} `.length).trim();
        }
        else if (command.toLowerCase().startsWith(`${commandLocateEn} `)) {
            name = command.slice(`${commandLocateEn} `.length).trim();
        }
        else if (command.toLowerCase().startsWith(`${commandLoc} `)) {
            name = command.slice(`${commandLoc} `.length).trim();
        }
        else if (command.toLowerCase().startsWith(`${commandLocEn} `)) {
            name = command.slice(`${commandLocEn} `.length).trim();
        }

        if (name === null) return null;

        const teamInfo = await this.getTeamInfoAsync();
        if (!(await this.isResponseValid(teamInfo))) return null;
        TeamHandler.handler(this, Client.client, teamInfo.teamInfo);
        this.team.updateTeam(teamInfo.teamInfo);

        for (const player of this.team.players) {
            if (player.name.toLowerCase().includes(name.toLowerCase())) {
                return Client.client.intlGet(this.guildId, 'locatePlayer', {
                    name: player.name,
                    location: player.pos.string
                });
            }
        }

        return Client.client.intlGet(this.guildId, 'couldNotIdentifyMember', { name: name });
    }

    async getCommandNearby(callerSteamId) {
        const teamInfo = await this.getTeamInfoAsync();
        if (!(await this.isResponseValid(teamInfo))) return null;
        TeamHandler.handler(this, Client.client, teamInfo.teamInfo);
        this.team.updateTeam(teamInfo.teamInfo);

        const caller = this.team.getPlayer(callerSteamId);
        let players = [...this.team.players].filter(e => e.steamId !== callerSteamId && e.isAlive === true);

        if (players.length === 0) {
            return Client.client.intlGet(this.guildId, 'noNearbyPlayers');
        }

        const closest = players.reduce(function (prev, curr) {
            if (Map.getDistance(prev.x, prev.y, caller.x, caller.y) <
                Map.getDistance(curr.x, curr.y, caller.x, caller.y)) {
                return prev;
            }
            else {
                return curr;
            }
        });

        const distance = Math.floor(Map.getDistance(closest.x, closest.y, caller.x, caller.y));
        return Client.client.intlGet(this.guildId, 'nearbyPlayer', {
            name: closest.name,
            distance: distance,
            location: closest.pos.location
        });
    }

    async getCommandTeammate(command) {
        const prefix = this.generalSettings.prefix;
        const commandTeammate = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxTeammate')}`;
        const commandTeammateEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxTeammate')}`;

        let name = null;
        if (command.toLowerCase().startsWith(`${commandTeammate} `)) {
            name = command.slice(`${commandTeammate} `.length).trim();
        }
        else if (command.toLowerCase().startsWith(`${commandTeammateEn} `)) {
            name = command.slice(`${commandTeammateEn} `.length).trim();
        }

        if (name === null) return null;

        const teamInfo = await this.getTeamInfoAsync();
        if (!(await this.isResponseValid(teamInfo))) return null;
        TeamHandler.handler(this, Client.client, teamInfo.teamInfo);
        this.team.updateTeam(teamInfo.teamInfo);

        for (const player of this.team.players) {
            if (player.name.toLowerCase().includes(name.toLowerCase())) {
                let status = '';
                if (!player.isAlive) {
                    status = Client.client.intlGet(this.guildId, 'teammateStatusDead');
                }
                else if (!player.isOnline) {
                    status = Client.client.intlGet(this.guildId, 'teammateStatusOffline');
                }
                else if (player.getAfkSeconds() >= Constants.AFK_TIME_SECONDS) {
                    status = Client.client.intlGet(this.guildId, 'teammateStatusAliveAfk', {
                        time: player.getAfkTime('dhs')
                    });
                }
                else {
                    status = Client.client.intlGet(this.guildId, 'teammateStatusOnline', {
                        time: player.getAliveTime()
                    });
                }

                return Client.client.intlGet(this.guildId, 'teammateStatus', {
                    name: player.name,
                    status: status,
                    location: player.pos.string
                });
            }
        }

        return Client.client.intlGet(this.guildId, 'couldNotIdentifyMember', { name: name });
    }

    async getCommandTeamLeader() {
        const teamInfo = await this.getTeamInfoAsync();
        if (!(await this.isResponseValid(teamInfo))) return null;
        TeamHandler.handler(this, Client.client, teamInfo.teamInfo);
        this.team.updateTeam(teamInfo.teamInfo);

        for (const player of this.team.players) {
            if (player.steamId === this.team.leaderSteamId) {
                return Client.client.intlGet(this.guildId, 'teamLeaderLocation', {
                    name: player.name,
                    location: player.pos.string
                });
            }
        }

        return Client.client.intlGet(this.guildId, 'teamLeaderNotFound');
    }

    async getCommandPing(command, callerSteamId) {
        const prefix = this.generalSettings.prefix;
        const commandPing = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxPing')}`;
        const commandPingEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxPing')}`;

        /* Check for !ping stop */
        const lowerCmd = command.toLowerCase();
        if (lowerCmd === `${commandPing} stop` || lowerCmd === `${commandPingEn} stop` ||
            lowerCmd === `${commandPing} parar` || lowerCmd === `${commandPingEn} parar`) {
            this.stopPing();
            return Client.client.intlGet(this.guildId, 'pingStopped');
        }

        /* Get caller info */
        const teamInfo = await this.getTeamInfoAsync();
        if (!(await this.isResponseValid(teamInfo))) return null;
        TeamHandler.handler(this, Client.client, teamInfo.teamInfo);
        this.team.updateTeam(teamInfo.teamInfo);

        const caller = this.team.getPlayer(callerSteamId);
        if (!caller) return null;

        /* Check for time argument: !ping [time] */
        let timeStr = null;
        if (lowerCmd.startsWith(`${commandPing} `)) {
            timeStr = command.slice(`${commandPing} `.length).trim();
        } else if (lowerCmd.startsWith(`${commandPingEn} `)) {
            timeStr = command.slice(`${commandPingEn} `.length).trim();
        }

        if (timeStr) {
            const totalSeconds = Timer.getSecondsFromStringTime(timeStr);
            if (totalSeconds !== null && totalSeconds > 0) {
                /* If already pinging, notify */
                if (this.pingInterval) {
                    return Client.client.intlGet(this.guildId, 'pingAlreadyActive');
                }

                const intervalSec = 30;
                const timeFormatted = Timer.secondsToFullScale(totalSeconds);
                const self = this;

                /* Start periodic ping */
                this.pingInterval = setInterval(async () => {
                    const info = await self.getTeamInfoAsync();
                    if (!(await self.isResponseValid(info))) return;
                    TeamHandler.handler(self, Client.client, info.teamInfo);
                    self.team.updateTeam(info.teamInfo);

                    const player = self.team.getPlayer(callerSteamId);
                    if (!player) return;

                    self.sendInGameMessage(Client.client.intlGet(self.guildId, 'pingLocation', {
                        name: player.name,
                        location: player.pos.string
                    }));
                }, intervalSec * 1000);

                /* Auto-stop after duration */
                this.pingTimeout = setTimeout(() => {
                    self.stopPing();
                    self.sendInGameMessage(Client.client.intlGet(self.guildId, 'pingStopped'));
                }, totalSeconds * 1000);

                return Client.client.intlGet(this.guildId, 'pingStarted', {
                    name: caller.name,
                    interval: intervalSec,
                    time: timeFormatted
                });
            }
        }

        /* One-shot ping: just show current location */
        return Client.client.intlGet(this.guildId, 'pingLocation', {
            name: caller.name,
            location: caller.pos.string
        });
    }

    stopPing() {
        if (this.pingInterval) {
            clearInterval(this.pingInterval);
            this.pingInterval = null;
        }
        if (this.pingTimeout) {
            clearTimeout(this.pingTimeout);
            this.pingTimeout = null;
        }
    }

    /* ------------------------------------------------------------------ */
    /*  !distance <A> <B>  — Euclidean distance between two points        */
    /*  Points can be player names or monument names. If only one arg is  */
    /*  given, the caller's own position is used as the second point.     */
    /* ------------------------------------------------------------------ */
    async getCommandDistance(command, callerSteamId) {
        const prefix = this.generalSettings.prefix;
        const cmdDistance = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxDistance')}`;
        const cmdDistanceEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxDistance')}`;
        const cmdDist = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxDist')}`;
        const cmdDistEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxDist')}`;

        let args = null;
        for (const cmd of [cmdDistance, cmdDistanceEn, cmdDist, cmdDistEn]) {
            if (command.toLowerCase().startsWith(`${cmd} `)) {
                args = command.slice(`${cmd} `.length).trim();
                break;
            }
        }
        if (!args) {
            return Client.client.intlGet(this.guildId, 'distanceUsage');
        }

        const teamInfo = await this.getTeamInfoAsync();
        if (!(await this.isResponseValid(teamInfo))) return null;
        TeamHandler.handler(this, Client.client, teamInfo.teamInfo);
        this.team.updateTeam(teamInfo.teamInfo);

        const mapSize = this.info.mapSize;

        /* Helper: resolve a name to {x, y, label} from players or monuments */
        const resolve = (name) => {
            const lower = name.toLowerCase();
            /* Try players first */
            for (const p of this.team.players) {
                if (p.name.toLowerCase().includes(lower)) {
                    return { x: p.x, y: p.y, label: p.name };
                }
            }
            /* Try monuments */
            if (this.map && this.map.monuments) {
                for (const mon of this.map.monuments) {
                    const info = this.map.monumentInfo[mon.token];
                    if (info && info.clean && info.clean.toLowerCase().includes(lower)) {
                        return { x: mon.x, y: mon.y, label: info.clean };
                    }
                }
            }
            return null;
        };

        /* Split on " to ", otherwise treat each whitespace token as separate */
        let parts;
        if (args.toLowerCase().includes(' to ')) {
            parts = args.split(/\s+to\s+/i).map(s => s.trim()).filter(Boolean);
        } else {
            parts = args.split(/\s+/);
        }

        let pointA, pointB;
        if (parts.length >= 2) {
            /* Try to resolve the full string as two halves split by "to" first */
            if (args.toLowerCase().includes(' to ')) {
                pointA = resolve(parts[0]);
                pointB = resolve(parts[1]);
            } else {
                /* Try concatenating: first try first token, then rest */
                pointA = resolve(parts[0]);
                pointB = resolve(parts.slice(1).join(' '));
                /* If second didn't resolve, try first two tokens as A, rest as B */
                if (!pointB && parts.length >= 3) {
                    pointA = resolve(parts.slice(0, 2).join(' '));
                    pointB = resolve(parts.slice(2).join(' '));
                }
            }
        } else if (parts.length === 1) {
            /* Single arg: distance from caller to target */
            pointB = resolve(parts[0]);
            const caller = this.team.players.find(p => p.steamId === callerSteamId);
            if (caller) {
                pointA = { x: caller.x, y: caller.y, label: caller.name };
            }
        }

        if (!pointA || !pointB) {
            return Client.client.intlGet(this.guildId, 'distanceUsage');
        }

        const dist = Math.round(Map.getDistance(pointA.x, pointA.y, pointB.x, pointB.y));
        return Client.client.intlGet(this.guildId, 'distanceBetween', {
            nameA: pointA.label,
            nameB: pointB.label,
            distance: dist.toString()
        });
    }

    /* ------------------------------------------------------------------ */
    /*  !monument <name>  — Find a monument's grid location               */
    /*  No args = list all monuments on the map.                          */
    /* ------------------------------------------------------------------ */
    async getCommandMonument(command) {
        const prefix = this.generalSettings.prefix;
        const cmdMon = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxMonument')}`;
        const cmdMonEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxMonument')}`;
        const cmdMonShort = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxMon')}`;
        const cmdMonShortEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxMon')}`;

        let name = null;
        for (const cmd of [cmdMon, cmdMonEn, cmdMonShort, cmdMonShortEn]) {
            if (command.toLowerCase().startsWith(`${cmd} `)) {
                name = command.slice(`${cmd} `.length).trim();
                break;
            }
            if (command.toLowerCase() === cmd) {
                name = '';
                break;
            }
        }
        if (name === null) return null;

        if (!this.map || !this.map.monuments || this.map.monuments.length === 0) {
            return Client.client.intlGet(this.guildId, 'monumentNotFound', { name: name || '?' });
        }

        const mapSize = this.info.mapSize;

        /* No argument: list all monuments */
        if (name === '') {
            const names = [];
            for (const mon of this.map.monuments) {
                const info = this.map.monumentInfo[mon.token];
                if (info && info.clean) {
                    const pos = Map.getPos(mon.x, mon.y, mapSize, this);
                    names.push(`${info.clean} [${pos.location}]`);
                }
            }
            if (names.length === 0) {
                return Client.client.intlGet(this.guildId, 'monumentNotFound', { name: '?' });
            }
            return Client.client.intlGet(this.guildId, 'monumentList', { list: names.join(', ') });
        }

        /* Search by partial name */
        const lower = name.toLowerCase();
        const matches = [];
        for (const mon of this.map.monuments) {
            const info = this.map.monumentInfo[mon.token];
            if (info && info.clean && info.clean.toLowerCase().includes(lower)) {
                const pos = Map.getPos(mon.x, mon.y, mapSize, this);
                matches.push(Client.client.intlGet(this.guildId, 'monumentLocation', {
                    name: info.clean,
                    location: pos.string
                }));
            }
        }

        if (matches.length === 0) {
            return Client.client.intlGet(this.guildId, 'monumentNotFound', { name: name });
        }
        return matches.join(' ');
    }

    /* ------------------------------------------------------------------ */
    /*  !alert <player> — Toggle connect/disconnect alerts for a player   */
    /*  !alert list — Show active alerts                                  */
    /*  !alert clear — Remove all alerts                                  */
    /* ------------------------------------------------------------------ */
    async getCommandAlert(command) {
        const prefix = this.generalSettings.prefix;
        const cmdAlert = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxAlert')}`;
        const cmdAlertEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxAlert')}`;

        let args = null;
        for (const cmd of [cmdAlert, cmdAlertEn]) {
            if (command.toLowerCase().startsWith(`${cmd} `)) {
                args = command.slice(`${cmd} `.length).trim();
                break;
            }
            if (command.toLowerCase() === cmd) {
                args = '';
                break;
            }
        }
        if (args === null) return null;

        /* No args: show usage */
        if (args === '') {
            return Client.client.intlGet(this.guildId, 'alertUsage');
        }

        const lower = args.toLowerCase();

        /* !alert list */
        if (lower === 'list') {
            if (this.alertList.length === 0) {
                return Client.client.intlGet(this.guildId, 'alertNone');
            }
            return Client.client.intlGet(this.guildId, 'alertList', {
                list: this.alertList.join(', ')
            });
        }

        /* !alert clear */
        if (lower === 'clear') {
            this.alertList = [];
            return Client.client.intlGet(this.guildId, 'alertCleared');
        }

        /* Toggle: if name already exists, remove it; otherwise add it */
        const idx = this.alertList.findIndex(n => n.toLowerCase() === lower);
        if (idx !== -1) {
            const removed = this.alertList.splice(idx, 1)[0];
            return Client.client.intlGet(this.guildId, 'alertRemoved', { name: removed });
        }

        this.alertList.push(args);
        return Client.client.intlGet(this.guildId, 'alertSet', { name: args });
    }

    /* Called from teamHandler when a player connects or disconnects */
    checkAlerts(playerName, isOnline) {
        if (this.alertList.length === 0) return;
        const lower = playerName.toLowerCase();
        for (const alertName of this.alertList) {
            if (lower.includes(alertName.toLowerCase()) || alertName.toLowerCase().includes(lower)) {
                const key = isOnline ? 'alertPlayerConnected' : 'alertPlayerDisconnected';
                const msg = Client.client.intlGet(this.guildId, key, { name: playerName });
                this.sendInGameMessage(msg);
                break;
            }
        }
    }

    /* ------------------------------------------------------------------ */
    /*  !watch <grid> [radius] [name]  — Watch a map zone for players     */
    /*  !watch list — Show active watches                                 */
    /*  !watch clear — Remove all watches                                 */
    /*  !watch remove <name> — Remove a specific watch                    */
    /* ------------------------------------------------------------------ */
    async getCommandWatch(command) {
        const prefix = this.generalSettings.prefix;
        const cmdWatch = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxWatch')}`;
        const cmdWatchEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxWatch')}`;

        let args = null;
        for (const cmd of [cmdWatch, cmdWatchEn]) {
            if (command.toLowerCase().startsWith(`${cmd} `)) {
                args = command.slice(`${cmd} `.length).trim();
                break;
            }
            if (command.toLowerCase() === cmd) {
                args = '';
                break;
            }
        }
        if (args === null) return null;

        if (args === '') {
            return Client.client.intlGet(this.guildId, 'watchUsage');
        }

        const lower = args.toLowerCase();

        /* !watch list */
        if (lower === 'list') {
            if (this.watchZones.length === 0) {
                return Client.client.intlGet(this.guildId, 'watchNone');
            }
            const items = this.watchZones.map(w => `${w.name} [${w.grid}] r=${w.radius}m`);
            return Client.client.intlGet(this.guildId, 'watchList', { list: items.join(', ') });
        }

        /* !watch clear */
        if (lower === 'clear') {
            this.watchZones = [];
            return Client.client.intlGet(this.guildId, 'watchCleared');
        }

        /* !watch remove <name> */
        if (lower.startsWith('remove ')) {
            const removeName = args.slice('remove '.length).trim().toLowerCase();
            const idx = this.watchZones.findIndex(w => w.name.toLowerCase() === removeName);
            if (idx !== -1) {
                const removed = this.watchZones.splice(idx, 1)[0];
                return Client.client.intlGet(this.guildId, 'watchRemoved', { name: removed.name });
            }
            return Client.client.intlGet(this.guildId, 'watchNone');
        }

        /* !watch <grid> [radius] [name] — add new watch zone */
        const tokens = args.split(/\s+/);
        const grid = tokens[0].toUpperCase();
        const radius = tokens.length >= 2 && !isNaN(tokens[1]) ? parseInt(tokens[1]) : 1;
        const watchName = tokens.length >= 3 ? tokens.slice(2).join(' ') : grid;

        /* Convert grid label (e.g. "G5") to approximate map coordinates */
        const mapSize = this.info.mapSize;
        const gridDiam = Map.gridDiameter;  /* 146.25 */
        const correctedMapSize = mapSize - (mapSize % gridDiam) + gridDiam;

        /* Parse letter(s) for X */
        const letterMatch = grid.match(/^([A-Z]+)/);
        const numberMatch = grid.match(/(\d+)$/);
        if (!letterMatch || !numberMatch) {
            return Client.client.intlGet(this.guildId, 'watchUsage');
        }

        const letters = letterMatch[1];
        let colIndex = 0;
        for (let i = 0; i < letters.length; i++) {
            colIndex = colIndex * 26 + (letters.charCodeAt(i) - 64);
        }
        colIndex -= 1; /* 0-based */
        const rowIndex = parseInt(numberMatch[1]) - 1; /* 0-based */
        const numberOfGrids = Math.floor(correctedMapSize / gridDiam);

        if (colIndex < 0 || colIndex >= numberOfGrids || rowIndex < 0 || rowIndex >= numberOfGrids) {
            return Client.client.intlGet(this.guildId, 'watchUsage');
        }

        const centerX = (colIndex + 0.5) * gridDiam;
        const centerY = (rowIndex + 0.5) * gridDiam;
        const watchRadius = radius * gridDiam; /* radius in grid-cells → map units */

        this.watchZones.push({
            name: watchName,
            grid: grid,
            x: centerX,
            y: centerY,
            radius: watchRadius,
            alerted: new Set()  /* steamIds already alerted, reset when they leave */
        });

        return Client.client.intlGet(this.guildId, 'watchSet', {
            location: grid,
            radius: Math.round(watchRadius).toString(),
            name: watchName
        });
    }

    /* Called from teamHandler after team update to check watch zones */
    checkWatchZones() {
        if (this.watchZones.length === 0) return;
        if (!this.team || !this.team.players) return;

        /* Gather team steamIds to exclude own team */
        const teamSteamIds = new Set(this.team.players.map(p => p.steamId));

        /* We check team members (online & alive) positions against watch zones.
           For now we watch ALL team players since we can't see non-team players'
           exact positions through the Rust+ API. */
        for (const player of this.team.players) {
            if (!player.isOnline || !player.isAlive) continue;

            for (const zone of this.watchZones) {
                const dist = Map.getDistance(player.x, player.y, zone.x, zone.y);
                if (dist <= zone.radius) {
                    if (!zone.alerted.has(player.steamId)) {
                        zone.alerted.add(player.steamId);
                        const pos = Map.getPos(player.x, player.y, this.info.mapSize, this);
                        const msg = Client.client.intlGet(this.guildId, 'watchAlert', {
                            name: zone.name,
                            player: player.name,
                            location: pos.string
                        });
                        this.sendInGameMessage(msg);
                    }
                } else {
                    /* Player left the zone, reset so we alert again on re-entry */
                    zone.alerted.delete(player.steamId);
                }
            }
        }
    }

    getRealSecondsUntilGameTime(targetGameTime) {
        let gameHoursLeft = targetGameTime - this.time.time;
        if (gameHoursLeft <= 0) gameHoursLeft += 24;
        return (gameHoursLeft / 24) * this.time.dayLengthMinutes * 60;
    }

    getCommandTime(isInfoChannel = false) {
        const timeStr = Timer.convertDecimalToHoursMinutes(this.time.time);
        if (isInfoChannel) {
            return [timeStr, this.time.getTimeTillDayOrNight('s')];
        }

        const sunriseStr = Timer.convertDecimalToHoursMinutes(this.time.sunrise);
        const sunsetStr = Timer.convertDecimalToHoursMinutes(this.time.sunset);
        const currentTime = Client.client.intlGet(this.guildId, 'inGameTime', { time: timeStr });

        /* Time until nightfall */
        let nightSec = this.getRealSecondsUntilGameTime(this.time.sunset);
        if (this.time.timeTillActive && this.time.isDay()) {
            const calibrated = this.time.getTimeTillDayOrNight();
            if (calibrated !== null) {
                const nightfall = Client.client.intlGet(this.guildId, 'nightfallIn', {
                    time: calibrated, sunset: sunsetStr
                });
                const daySec = this.getRealSecondsUntilGameTime(this.time.sunrise);
                let dayCalibrated = Timer.secondsToFullScale(daySec);
                const daylight = Client.client.intlGet(this.guildId, 'daylightIn', {
                    time: dayCalibrated, sunrise: sunriseStr
                });
                return `${currentTime} ${nightfall} ${daylight}`;
            }
        }
        if (this.time.timeTillActive && this.time.isNight()) {
            const calibrated = this.time.getTimeTillDayOrNight();
            if (calibrated !== null) {
                const daylight = Client.client.intlGet(this.guildId, 'daylightIn', {
                    time: calibrated, sunrise: sunriseStr
                });
                const nightfall = Client.client.intlGet(this.guildId, 'nightfallIn', {
                    time: Timer.secondsToFullScale(nightSec), sunset: sunsetStr
                });
                return `${currentTime} ${daylight} ${nightfall}`;
            }
        }

        const nightfall = Client.client.intlGet(this.guildId, 'nightfallIn', {
            time: Timer.secondsToFullScale(nightSec), sunset: sunsetStr
        });
        const daySec = this.getRealSecondsUntilGameTime(this.time.sunrise);
        const daylight = Client.client.intlGet(this.guildId, 'daylightIn', {
            time: Timer.secondsToFullScale(daySec), sunrise: sunriseStr
        });

        if (this.time.isDay()) {
            return `${currentTime} ${nightfall} ${daylight}`;
        }
        return `${currentTime} ${daylight} ${nightfall}`;
    }

    getCommandDay() {
        const sunriseStr = Timer.convertDecimalToHoursMinutes(this.time.sunrise);
        const sunsetStr = Timer.convertDecimalToHoursMinutes(this.time.sunset);

        if (this.time.isDay()) {
            /* Already day — show time until nightfall */
            let nightStr = null;
            if (this.time.timeTillActive) {
                nightStr = this.time.getTimeTillDayOrNight();
            }
            if (!nightStr) {
                nightStr = Timer.secondsToFullScale(this.getRealSecondsUntilGameTime(this.time.sunset));
            }
            return Client.client.intlGet(this.guildId, 'currentlyDayNightfallIn', {
                time: nightStr, sunset: sunsetStr
            });
        }

        /* It's night — show time until daylight */
        let dayStr = null;
        if (this.time.timeTillActive) {
            dayStr = this.time.getTimeTillDayOrNight();
        }
        if (!dayStr) {
            dayStr = Timer.secondsToFullScale(this.getRealSecondsUntilGameTime(this.time.sunrise));
        }
        return Client.client.intlGet(this.guildId, 'currentlyNightDaylightIn', {
            time: dayStr, sunrise: sunriseStr
        });
    }

    getCommandNight() {
        const sunriseStr = Timer.convertDecimalToHoursMinutes(this.time.sunrise);
        const sunsetStr = Timer.convertDecimalToHoursMinutes(this.time.sunset);

        if (this.time.isNight()) {
            /* Already night — show time until daylight */
            let dayStr = null;
            if (this.time.timeTillActive) {
                dayStr = this.time.getTimeTillDayOrNight();
            }
            if (!dayStr) {
                dayStr = Timer.secondsToFullScale(this.getRealSecondsUntilGameTime(this.time.sunrise));
            }
            return Client.client.intlGet(this.guildId, 'currentlyNightDaylightIn', {
                time: dayStr, sunrise: sunriseStr
            });
        }

        /* It's day — show time until nightfall */
        let nightStr = null;
        if (this.time.timeTillActive) {
            nightStr = this.time.getTimeTillDayOrNight();
        }
        if (!nightStr) {
            nightStr = Timer.secondsToFullScale(this.getRealSecondsUntilGameTime(this.time.sunset));
        }
        return Client.client.intlGet(this.guildId, 'currentlyDayNightfallIn', {
            time: nightStr, sunset: sunsetStr
        });
    }

    getCommandVend(command) {
        const prefix = this.generalSettings.prefix;
        const commandVend = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxVend')}`;
        const commandVendEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxVend')}`;
        const commandLevel = `${Client.client.intlGet(this.guildId, 'commandSyntaxLevel')}`;
        const commandLevelEn = `${Client.client.intlGet('en', 'commandSyntaxLevel')}`;
        const commandBasic = `${Client.client.intlGet(this.guildId, 'commandSyntaxBasic')}`;
        const commandBasicEn = `${Client.client.intlGet('en', 'commandSyntaxBasic')}`;
        const commandAdvanced = `${Client.client.intlGet(this.guildId, 'commandSyntaxAdvanced')}`;
        const commandAdvancedEn = `${Client.client.intlGet('en', 'commandSyntaxAdvanced')}`;

        // Remove the command prefix
        if (command.toLowerCase().startsWith(`${commandVend} `)) {
            command = command.slice(`${commandVend} `.length).trim();
        }
        else {
            command = command.slice(`${commandVendEn} `.length).trim();
        }

        const cmdLower = command.toLowerCase();
        let filterType = null;
        let targetId = null;

        // Parse "level X" or "basic" or "advanced"
        if (cmdLower.startsWith(`${commandLevel} `) || cmdLower.startsWith(`${commandLevelEn} `)) {
            const parts = cmdLower.split(' ');
            if (parts.length !== 2) {
                return Client.client.intlGet(this.guildId, 'invalidWorkbenchLevel');
            }
            
            const level = parseInt(parts[1]);
            if (![1, 2, 3].includes(level)) {
                return Client.client.intlGet(this.guildId, 'invalidWorkbenchLevel');
            }

            filterType = 'workbench';
            const workbenchIds = {
                1: "1524187186",
                2: "-41896755",
                3: "-1607980696"
            };
            targetId = workbenchIds[level];
        }
        else if (cmdLower === commandBasic || cmdLower === commandBasicEn) {
            filterType = 'item';
            targetId = "-143481979"; // Basic Blueprint Fragment
        }
        else if (cmdLower === commandAdvanced || cmdLower === commandAdvancedEn) {
            filterType = 'item';
            targetId = "-1896395719"; // Advanced Blueprint Fragment
        }
        else {
            return Client.client.intlGet(this.guildId, 'invalidWorkbenchLevel');
        }

        const targetWorkbenchId = targetId;

        // Collect items from vending machines
        const results = [];
        for (const vendingMachine of this.mapMarkers.vendingMachines) {
            if (!vendingMachine.hasOwnProperty('sellOrders')) continue;

            for (const order of vendingMachine.sellOrders) {
                if (order.amountInStock === 0) continue;

                const orderItemId = order.itemId.toString();
                const orderCurrencyId = order.currencyId.toString();
                
                // Check if item exists
                if (!Client.client.items.items.hasOwnProperty(orderItemId)) continue;

                let matches = false;

                if (filterType === 'workbench') {
                    // Check if item requires this workbench level
                    const craftData = require('../staticFiles/rustlabsCraftData.json');
                    if (craftData.hasOwnProperty(orderItemId)) {
                        const itemWorkbench = craftData[orderItemId].workbench;
                        if (itemWorkbench === targetWorkbenchId) {
                            matches = true;
                        }
                    }
                }
                else if (filterType === 'item') {
                    // Check if selling or buying the target item (blueprint fragment)
                    if (orderItemId === targetId || orderCurrencyId === targetId) {
                        matches = true;
                    }
                }

                if (!matches) continue;

                // Get item and cost names
                const itemName = Client.client.items.getName(orderItemId);
                const costName = Client.client.items.getName(orderCurrencyId);
                
                const result = Client.client.intlGet(this.guildId, 'vendingItemFormat', {
                    item: itemName,
                    quantity: order.quantity,
                    cost: costName,
                    costQuantity: order.costPerItem,
                    stock: order.amountInStock,
                    location: vendingMachine.location.string
                });
                
                results.push(result);
            }
        }

        if (results.length === 0) {
            return Client.client.intlGet(this.guildId, 'noVendingItemsFound');
        }

        return results;
    }

    getCommandTimer(command) {
        const prefix = this.generalSettings.prefix;
        const commandTimer = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxTimer')}`;
        const commandTimerEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxTimer')}`;
        const commandTimers = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxTimers')}`;
        const commandTimersEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxTimers')}`;
        const commandAdd = `${Client.client.intlGet(this.guildId, 'commandSyntaxAdd')}`;
        const commandAddEn = `${Client.client.intlGet('en', 'commandSyntaxAdd')}`;
        const commandRemove = `${Client.client.intlGet(this.guildId, 'commandSyntaxRemove')}`;
        const commandRemoveEn = `${Client.client.intlGet('en', 'commandSyntaxRemove')}`;

        if (command.toLowerCase() === `${commandTimers}` || command.toLowerCase() === `${commandTimersEn}`) {
            if (Object.keys(this.timers).length === 0) {
                return Client.client.intlGet(this.guildId, 'noActiveTimers');
            }

            const strings = [];
            for (const [id, content] of Object.entries(this.timers)) {
                const timeLeft = Timer.getTimeLeftOfTimer(content.timer);
                strings.push(Client.client.intlGet(this.guildId, 'timeLeftTimer', {
                    id: parseInt(id),
                    time: timeLeft,
                    message: content.message
                }));
            }
            return strings;
        }

        if (command.toLowerCase().startsWith(`${commandTimer} `)) {
            command = command.slice(`${commandTimer} `.length).trim();
        }
        else {
            command = command.slice(`${commandTimerEn} `.length).trim();
        }
        const subcommand = command.replace(/ .*/, '');
        const rest = command.slice(subcommand.length + 1);

        switch (subcommand.toLowerCase()) {
            case commandAddEn:
            case commandAdd: {
                const time = rest.replace(/ .*/, '');
                const message = rest.slice(time.length + 1);
                if (message === '') return Client.client.intlGet(this.guildId, 'missingTimerMessage');

                const timeSeconds = Timer.getSecondsFromStringTime(time);
                if (timeSeconds === null) return Client.client.intlGet(this.guildId, 'timeFormatInvalid');

                let id = 0;
                while (Object.keys(this.timers).map(Number).includes(id)) {
                    id += 1;
                }

                this.timers[id] = {
                    timer: new Timer.timer(
                        () => {
                            this.sendInGameMessage(Client.client.intlGet(this.guildId, 'timer',
                                { message: message }), 'TIMER');
                            delete this.timers[id]
                        },
                        timeSeconds * 1000),
                    message: message
                };
                this.timers[id].timer.start();

                return Client.client.intlGet(this.guildId, 'timerSet', { time: time });
            } break;

            case commandRemoveEn:
            case commandRemove: {
                const id = parseInt(rest.replace(/ .*/, ''));
                if (isNaN(id)) return Client.client.intlGet(this.guildId, 'timerIdInvalid');

                if (!Object.keys(this.timers).map(Number).includes(id)) {
                    return Client.client.intlGet(this.guildId, 'timerIdDoesNotExist', { id: id });
                }

                this.timers[id].timer.stop();
                delete this.timers[id];

                return Client.client.intlGet(this.guildId, 'timerRemoved', { id: id });
            } break;

            default: {
                return null;
            } break;
        }
    }

    async getCommandTranslateTo(command) {
        const prefix = this.generalSettings.prefix;
        const commandTr = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxTranslateTo')}`;
        const commandTrEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxTranslateTo')}`;
        const commandLanguage = `${Client.client.intlGet(this.guildId, 'commandSyntaxLanguage')}`;
        const commandLanguageEn = `${Client.client.intlGet('en', 'commandSyntaxLanguage')}`;

        if (command.toLowerCase().startsWith(`${commandTr} ${commandLanguage} `) ||
            command.toLowerCase().startsWith(`${commandTrEn} ${commandLanguageEn} `)) {

            let language = null;
            if (command.toLowerCase().startsWith(`${commandTr} ${commandLanguage} `)) {
                language = command.slice(`${commandTr} ${commandLanguage} `.length).trim();
            }
            else {
                language = command.slice(`${commandTrEn} ${commandLanguageEn} `.length).trim();
            }

            if (language in Languages) {
                return Client.client.intlGet(this.guildId, 'languageCode', {
                    code: Languages[language]
                });
            }
            else {
                return Client.client.intlGet(this.guildId, 'couldNotFindLanguage', {
                    language: language
                });
            }
        }

        if (command.toLowerCase().startsWith(`${commandTr} `)) {
            command = command.slice(`${commandTr} `.length).trim();
        }
        else {
            command = command.slice(`${commandTrEn} `.length).trim();
        }
        const language = command.replace(/ .*/, '');
        const text = command.slice(language.length).trim();

        if (language === '' || text === '') {
            return Client.client.intlGet(this.guildId, 'missingArguments');
        }

        try {
            return await Translate(text, language);
        }
        catch (e) {
            return Client.client.intlGet(this.guildId, 'languageLangNotSupported', {
                language: language
            });
        }
    }

    async getCommandTranslateFromTo(command) {
        const prefix = this.generalSettings.prefix;
        const commandTrf = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxTranslateFromTo')}`;
        const commandTrfEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxTranslateFromTo')}`;

        if (command.toLowerCase().startsWith(`${commandTrf}`)) {
            command = command.slice(`${commandTrf} `.length).trim();
        }
        else {
            command = command.slice(`${commandTrfEn} `.length).trim();
        }

        const languageFrom = command.replace(/ .*/, '');
        command = command.slice(languageFrom.length).trim();
        const languageTo = command.replace(/ .*/, '');
        const text = command.slice(languageTo.length).trim();

        if (languageFrom === '' || languageTo === '' || text === '') {
            return Client.client.intlGet(this.guildId, 'missingArguments');
        }

        try {
            return await Translate(text, { from: languageFrom, to: languageTo });
        }
        catch (e) {
            const regex = new RegExp('The language "(.*?)"');
            const invalidLanguage = regex.exec(e.message);

            if (invalidLanguage.length === 2) {
                return Client.client.intlGet(this.guildId, 'languageLangNotSupported', {
                    language: invalidLanguage[1]
                });
            }

            return Client.client.intlGet(this.guildId, 'languageNotSupported');
        }
    }

    async getCommandTTS(command, callerName) {
        const prefix = this.generalSettings.prefix;
        const commandTTS = `${prefix}${Client.client.intlGet(this.guildId, 'commandSyntaxTTS')}`;
        const commandTTSEn = `${prefix}${Client.client.intlGet('en', 'commandSyntaxTTS')}`;

        let text = null;
        if (command.toLowerCase().startsWith(`${commandTTS}`)) {
            text = command.slice(`${commandTTS} `.length).trim();
        }
        else {
            text = command.slice(`${commandTTSEn} `.length).trim();
        }

        await DiscordMessages.sendTTSMessage(this.guildId, callerName, text);
        return Client.client.intlGet(this.guildId, 'sentTextToSpeech');
    }

    getCommandUnmute() {
        const instance = Client.client.getInstance(this.guildId);

        /* Clear any existing auto-unmute timeout */
        if (this.muteUnmuteTimeout) {
            clearTimeout(this.muteUnmuteTimeout);
            this.muteUnmuteTimeout = null;
        }

        instance.generalSettings.muteInGameBotMessages = false;
        this.generalSettings.muteInGameBotMessages = false;
        Client.client.setInstance(this.guildId, instance);

        return Client.client.intlGet(this.guildId, 'inGameBotMessagesUnmuted');
    }

    getCommandUpkeep() {
        const instance = Client.client.getInstance(this.guildId);
        let cupboardFound = false;
        const strings = [];
        for (const [key, value] of Object.entries(instance.serverList[this.serverId].storageMonitors)) {
            if (value.type !== 'toolCupboard') continue;

            if (value.upkeep) {
                cupboardFound = true;
                const upkeepStr = Client.client.intlGet(this.guildId, 'upkeep').toLowerCase();
                strings.push(`${value.name} [${key}] ${upkeepStr}: ${value.upkeep}`);
            }
        }

        if (!cupboardFound) return Client.client.intlGet(this.guildId, 'noToolCupboardWereFound');

        return strings;
    }

    getCommandUptime() {
        let uptimeBot = Client.client.uptimeBot;
        let uptimeServer = this.uptimeServer;

        if (uptimeBot !== null) {
            const seconds = (new Date() - uptimeBot) / 1000;
            uptimeBot = Timer.secondsToFullScale(seconds);
        }
        else {
            uptimeBot = Client.client.intlGet(this.guildId, 'offline');
        }

        if (uptimeServer !== null) {
            const seconds = (new Date() - uptimeServer) / 1000;
            uptimeServer = Timer.secondsToFullScale(seconds);
        }
        else {
            uptimeServer = Client.client.intlGet(this.guildId, 'offline');
        }

        let string = `${Client.client.intlGet(this.guildId, 'bot')}: ${uptimeBot} `;
        string += `${Client.client.intlGet(this.guildId, 'server')}: ${uptimeServer}.`;

        return string.charAt(0).toUpperCase() + string.slice(1);
    }

    getCommandWipe(isInfoChannel = false) {
        if (isInfoChannel) {
            return Client.client.intlGet(this.guildId, 'dayOfWipe', {
                day: Math.ceil(this.info.getSecondsSinceWipe() / (60 * 60 * 24))
            });
        }
        else {
            return Client.client.intlGet(this.guildId, 'timeSinceWipe', {
                time: this.info.getTimeSinceWipe()
            });
        }
    }

    getCommandTravelingVendor(isInfoChannel = false) {
        const strings = [];
        for (const travelingVendor of this.mapMarkers.travelingVendors) {
            if (isInfoChannel) {
                return Client.client.intlGet(this.guildId, 'atLocation', {
                    location: travelingVendor.location.string
                });
            }
            else {
                strings.push(Client.client.intlGet(this.guildId, 'travelingVendorLocatedAt', {
                    location: travelingVendor.location.string
                }));
            }
        }

        if (strings.length === 0) {
            const wasOnMap = this.mapMarkers.timeSinceTravelingVendorWasOnMap;

            if (wasOnMap == null) {
                return isInfoChannel ? Client.client.intlGet(this.guildId, 'notActive') :
                    Client.client.intlGet(this.guildId, 'travelingVendorNotCurrentlyOnMap');
            }
            else if (wasOnMap !== null) {
                const secondsSince = (new Date() - wasOnMap) / 1000;
                if (isInfoChannel) {
                    const timeSince = Timer.secondsToFullScale(secondsSince, 's');
                    return Client.client.intlGet(this.guildId, 'timeSinceLast', {
                        time: timeSince
                    });
                }
                else {
                    const timeSince = Timer.secondsToFullScale(secondsSince);
                    return Client.client.intlGet(this.guildId, 'timeSinceTravelingVendorWasOnMap', {
                        time: timeSince
                    });
                }
            }
        }

        return strings;
    }
}

module.exports = RustPlus;
