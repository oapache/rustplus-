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
const Gm = require('gm');
const Jimp = require('jimp');
const Path = require('path');

const Constants = require('../util/constants.js');
const MapUtils = require('../util/map.js');
const Client = require('../../index.ts');

class Map {
    constructor(map, rustplus) {
        this._width = map.width;
        this._height = map.height;
        Client.client.rustplusMaps[rustplus.guildId] = map.jpgImage;
        this._oceanMargin = map.oceanMargin;
        this._monuments = map.monuments;
        this._background = map.background;

        this._rustplus = rustplus;

        this._font = null;

        this._mapMarkerImageMeta = {
            map: {
                image: Path.join(__dirname, '..', '..', `maps/${this.rustplus.guildId}_map_clean.png`),
                size: null, type: null, jimp: null
            },
            player: {
                image:
                    Path.join(__dirname, '..', 'resources/images/markers/player.png'), size: 20, type: 1, jimp: null
            },
            shop: {
                image:
                    Path.join(__dirname, '..', 'resources/images/markers/shop.png'), size: 20, type: 3, jimp: null
            },
            chinook: {
                image:
                    Path.join(__dirname, '..', 'resources/images/markers/chinook.png'), size: 50, type: 4, jimp: null
            },
            cargo: {
                image:
                    Path.join(__dirname, '..', 'resources/images/markers/cargo.png'), size: 100, type: 5, jimp: null
            },
            blade: {
                image:
                    Path.join(__dirname, '..', 'resources/images/markers/blade.png'), size: 25, type: 7, jimp: null
            },
            heli: {
                image:
                    Path.join(__dirname, '..', 'resources/images/markers/heli.png'), size: 20, type: 8, jimp: null
            },
            tunnels: {
                image:
                    Path.join(__dirname, '..', 'resources/images/markers/tunnels.png'), size: 35, type: 9, jimp: null
            },
            tunnels_link: {
                image:
                    Path.join(__dirname, '..', 'resources/images/markers/tunnels_link.png'), size: 35, type: 10,
                jimp: null
            },
            crate: {
                size: 18, type: 6, jimp: null, generated: true, color: 0xFFD700FF
            },
            explosion: {
                size: 14, type: 2, jimp: null, generated: true, color: 0xFF4500FF
            },
            player_online: {
                size: 14, jimp: null, generated: true, color: 0x44FF44FF
            },
            player_offline: {
                size: 12, jimp: null, generated: true, color: 0x888888FF
            },
            device_switch_on: {
                size: 12, jimp: null, generated: true, color: 0x00CC00FF
            },
            device_switch_off: {
                size: 12, jimp: null, generated: true, color: 0xFF4444FF
            },
            device_alarm: {
                size: 12, jimp: null, generated: true, color: 0xFFA500FF
            },
            device_storage: {
                size: 12, jimp: null, generated: true, color: 0x00BFFFFF
            }
        }

        this._monumentInfo = {
            AbandonedMilitaryBase: {
                clean: Client.client.intlGet(rustplus.guildId, 'abandonedMilitaryBase'),
                map: Client.client.intlGet(rustplus.guildId, 'abandonedMilitaryBase').toUpperCase(),
                radius: 46
            },
            airfield_display_name: {
                clean: Client.client.intlGet(rustplus.guildId, 'airfield'),
                map: Client.client.intlGet(rustplus.guildId, 'airfield').toUpperCase(),
                radius: 120
            },
            arctic_base_a: {
                clean: Client.client.intlGet(rustplus.guildId, 'arcticResearchBase'),
                map: Client.client.intlGet(rustplus.guildId, 'arcticResearchBase').toUpperCase(),
                radius: 64
            },
            bandit_camp: {
                clean: Client.client.intlGet(rustplus.guildId, 'banditCamp'),
                map: Client.client.intlGet(rustplus.guildId, 'banditCamp').toUpperCase(),
                radius: 82
            },
            dome_monument_name: {
                clean: Client.client.intlGet(rustplus.guildId, 'theDome'),
                map: Client.client.intlGet(rustplus.guildId, 'theDome').toUpperCase(),
                radius: 50
            },
            excavator: {
                clean: Client.client.intlGet(rustplus.guildId, 'giantExcavatorPit'),
                map: Client.client.intlGet(rustplus.guildId, 'giantExcavatorPit').toUpperCase(),
                radius: 110
            },
            ferryterminal: {
                clean: Client.client.intlGet(rustplus.guildId, 'ferryTerminal'),
                map: Client.client.intlGet(rustplus.guildId, 'ferryTerminal').toUpperCase(),
                radius: 88
            },
            fishing_village_display_name: {
                clean: Client.client.intlGet(rustplus.guildId, 'fishingVillage'),
                map: Client.client.intlGet(rustplus.guildId, 'fishingVillage').toUpperCase(),
                radius: 31
            },
            gas_station: {
                clean: Client.client.intlGet(rustplus.guildId, 'oxumsGasStation'),
                map: Client.client.intlGet(rustplus.guildId, 'oxumsGasStation').toUpperCase(),
                radius: 28
            },
            harbor_2_display_name: {
                clean: Client.client.intlGet(rustplus.guildId, 'harbor'),
                map: Client.client.intlGet(rustplus.guildId, 'harbor').toUpperCase(),
                radius: 96
            },
            harbor_display_name: {
                clean: Client.client.intlGet(rustplus.guildId, 'harbor'),
                map: Client.client.intlGet(rustplus.guildId, 'harbor').toUpperCase(),
                radius: 96
            },
            junkyard_display_name: {
                clean: Client.client.intlGet(rustplus.guildId, 'junkyard'),
                map: Client.client.intlGet(rustplus.guildId, 'junkyard').toUpperCase(),
                radius: 88
            },
            large_fishing_village_display_name: {
                clean: Client.client.intlGet(rustplus.guildId, 'largeFishingVillage'),
                map: Client.client.intlGet(rustplus.guildId, 'largeFishingVillage').toUpperCase(),
                radius: 40
            },
            large_oil_rig: {
                clean: Client.client.intlGet(rustplus.guildId, 'largeOilRig'),
                map: Client.client.intlGet(rustplus.guildId, 'largeOilRig').toUpperCase(),
                radius: 40
            },
            launchsite: {
                clean: Client.client.intlGet(rustplus.guildId, 'launchSite'),
                map: Client.client.intlGet(rustplus.guildId, 'launchSite').toUpperCase(),
                radius: 250
            },
            lighthouse_display_name: {
                clean: Client.client.intlGet(rustplus.guildId, 'lighthouse'),
                map: Client.client.intlGet(rustplus.guildId, 'lighthouse').toUpperCase(),
                radius: 28
            },
            military_tunnels_display_name: {
                clean: Client.client.intlGet(rustplus.guildId, 'militaryTunnel'),
                map: Client.client.intlGet(rustplus.guildId, 'militaryTunnel').toUpperCase(),
                radius: 122
            },
            mining_outpost_display_name: {
                clean: Client.client.intlGet(rustplus.guildId, 'miningOutpost'),
                map: Client.client.intlGet(rustplus.guildId, 'miningOutpost').toUpperCase(),
                radius: 17
            },
            missile_silo_monument: {
                clean: Client.client.intlGet(rustplus.guildId, 'missileSilo'),
                map: Client.client.intlGet(rustplus.guildId, 'missileSilo').toUpperCase(),
                radius: 81
            },
            mining_quarry_hqm_display_name: {
                clean: Client.client.intlGet(rustplus.guildId, 'hqmQuarry'),
                map: Client.client.intlGet(rustplus.guildId, 'hqmQuarry').toUpperCase(),
                radius: 27
            },
            mining_quarry_stone_display_name: {
                clean: Client.client.intlGet(rustplus.guildId, 'stoneQuarry'),
                map: Client.client.intlGet(rustplus.guildId, 'stoneQuarry').toUpperCase(),
                radius: 35
            },
            mining_quarry_sulfur_display_name: {
                clean: Client.client.intlGet(rustplus.guildId, 'sulfurQuarry'),
                map: Client.client.intlGet(rustplus.guildId, 'sulfurQuarry').toUpperCase(),
                radius: 33
            },
            oil_rig_small: {
                clean: Client.client.intlGet(rustplus.guildId, 'oilRig'),
                map: Client.client.intlGet(rustplus.guildId, 'oilRig').toUpperCase(),
                radius: 32
            },
            outpost: {
                clean: Client.client.intlGet(rustplus.guildId, 'outpost'),
                map: Client.client.intlGet(rustplus.guildId, 'outpost').toUpperCase(),
                radius: 81
            },
            power_plant_display_name: {
                clean: Client.client.intlGet(rustplus.guildId, 'powerPlant'),
                map: Client.client.intlGet(rustplus.guildId, 'powerPlant').toUpperCase(),
                radius: 112
            },
            satellite_dish_display_name: {
                clean: Client.client.intlGet(rustplus.guildId, 'satelliteDish'),
                map: Client.client.intlGet(rustplus.guildId, 'satelliteDish').toUpperCase(),
                radius: 78
            },
            sewer_display_name: {
                clean: Client.client.intlGet(rustplus.guildId, 'sewerBranch'),
                map: Client.client.intlGet(rustplus.guildId, 'sewerBranch').toUpperCase(),
                radius: 87
            },
            stables_a: {
                clean: Client.client.intlGet(rustplus.guildId, 'ranch'),
                map: Client.client.intlGet(rustplus.guildId, 'ranch').toUpperCase(),
                radius: 35
            },
            stables_b: {
                clean: Client.client.intlGet(rustplus.guildId, 'largeBarn'),
                map: Client.client.intlGet(rustplus.guildId, 'largeBarn').toUpperCase(),
                radius: 35
            },
            supermarket: {
                clean: Client.client.intlGet(rustplus.guildId, 'abandonedSupermarket'),
                map: Client.client.intlGet(rustplus.guildId, 'abandonedSupermarket').toUpperCase(),
                radius: 19
            },
            swamp_c: {
                clean: Client.client.intlGet(rustplus.guildId, 'abandonedCabins'),
                map: Client.client.intlGet(rustplus.guildId, 'abandonedCabins').toUpperCase(),
                radius: 42
            },
            train_tunnel_display_name: {
                clean: '',
                map: '',
                radius: 0
            },
            train_tunnel_link_display_name: {
                clean: '',
                map: '',
                radius: 0
            },
            train_yard_display_name: {
                clean: Client.client.intlGet(rustplus.guildId, 'trainYard'),
                map: Client.client.intlGet(rustplus.guildId, 'trainYard').toUpperCase(),
                radius: 115
            },
            underwater_lab: {
                clean: Client.client.intlGet(rustplus.guildId, 'underwaterLab'),
                map: Client.client.intlGet(rustplus.guildId, 'underwaterLab').toUpperCase(),
                radius: 75
            },
            water_treatment_plant_display_name: {
                clean: Client.client.intlGet(rustplus.guildId, 'waterTreatmentPlant'),
                map: Client.client.intlGet(rustplus.guildId, 'waterTreatmentPlant').toUpperCase(),
                radius: 110
            }
        }

        this.resetImageAndMeta();
    }

    /* Getters and Setters */
    get width() { return this._width; }
    set width(width) { this._width = width; }
    get height() { return this._height; }
    set height(height) { this._height = height; }
    get oceanMargin() { return this._oceanMargin; }
    set oceanMargin(oceanMargin) { this._oceanMargin = oceanMargin; }
    get monuments() { return this._monuments; }
    set monuments(monuments) { this._monuments = monuments; }
    get background() { return this._background; }
    set background(background) { this._background = background; }
    get rustplus() { return this._rustplus; }
    set rustplus(rustplus) { this._rustplus = rustplus; }
    get font() { return this._font; }
    set font(font) { this._font = font; }
    get mapMarkerImageMeta() { return this._mapMarkerImageMeta; }
    set mapMarkerImageMeta(mapMarkerImageMeta) { this._mapMarkerImageMeta = mapMarkerImageMeta; }
    get monumentInfo() { return this._monumentInfo; }
    set monumentInfo(monumentInfo) { this._monumentInfo = monumentInfo; }

    /* Change checkers */
    isWidthChanged(map) { return ((this.width) !== (map.width)); }
    isHeightChanged(map) { return ((this.height) !== (map.height)); }
    isOceanMarginChanged(map) { return ((this.oceanMargin) !== (map.oceanMargin)); }
    isMonumentsChanged(map) { return ((JSON.stringify(this.monuments)) !== (JSON.stringify(map.monuments))); }
    isBackgroundChanged(map) { return ((this.background) !== (map.background)); }

    updateMap(map) {
        this.width = map.width;
        this.height = map.height;
        Client.client.rustplusMaps[this.rustplus.guildId] = map.jpgImage;
        this.oceanMargin = map.oceanMargin;
        this.monuments = map.monuments;
        this.background = map.background;

        this.resetImageAndMeta();
    }

    async resetImageAndMeta() {
        await this.writeMapClean();
        await this.setupFont();
        await this.setupMapMarkerImages();
    }

    async writeMapClean() {
        await Fs.writeFileSync(this.mapMarkerImageMeta.map.image, Client.client.rustplusMaps[this.rustplus.guildId]);
    }

    async setupFont() {
        if (this.rustplus.generalSettings.language === 'en') {
            this.font = await Jimp.loadFont(
                Path.join(__dirname, '..', 'resources/fonts/PermanentMarker.fnt'));
        }
        else {
            this.font = await Jimp.loadFont(
                Path.join(__dirname, '..', 'resources/fonts/YuGothic.fnt'));
        }
    }

    async setupMapMarkerImages() {
        for (const [marker, content] of Object.entries(this.mapMarkerImageMeta)) {
            if (content.generated) {
                content.jimp = await this.createCircleMarker(content.size, content.color);
            } else {
                content.jimp = await Jimp.read(content.image);
                if (marker !== 'map') {
                    content.jimp.resize(content.size, content.size);
                }
            }
        }
    }

    async createCircleMarker(size, hexColor) {
        return new Promise((resolve, reject) => {
            new Jimp(size, size, 0x00000000, (err, image) => {
                if (err) return reject(err);
                const r = size / 2;
                for (let px = 0; px < size; px++) {
                    for (let py = 0; py < size; py++) {
                        const dist = Math.sqrt((px - r + 0.5) ** 2 + (py - r + 0.5) ** 2);
                        if (dist <= r - 1) {
                            image.setPixelColor(hexColor, px, py);
                        } else if (dist <= r) {
                            image.setPixelColor(0x00000099, px, py);
                        }
                    }
                }
                resolve(image);
            });
        });
    }

    async mapAppendMonuments() {
        if (this.rustplus.info === null) {
            this.rustplus.log(Client.client.intlGet(null, 'warningCap'),
                Client.client.intlGet(null, 'couldNotAppendMapMonuments'));
            return;
        }

        for (let monument of this.monuments) {
            let x = monument.x * ((this.width - 2 * this.oceanMargin) / this.rustplus.info.mapSize) + this.oceanMargin;
            let n = this.height - 2 * this.oceanMargin;
            let y = this.height - (monument.y * (n / this.rustplus.info.mapSize) + this.oceanMargin);

            try {
                if (monument.token === "train_tunnel_display_name") {
                    let size = this.mapMarkerImageMeta.tunnels.size;
                    this.mapMarkerImageMeta.map.jimp.composite(
                        this.mapMarkerImageMeta.tunnels.jimp, x - (size / 2), y - (size / 2)
                    );
                }
                else if (monument.token === "train_tunnel_link_display_name") {
                    let size = this.mapMarkerImageMeta.tunnels_link.size;
                    this.mapMarkerImageMeta.map.jimp.composite(
                        this.mapMarkerImageMeta.tunnels_link.jimp, x - (size / 2), y - (size / 2)
                    );
                }
                else {
                    /* Compensate for the text placement */
                    if (monument.token === 'DungeonBase') continue;

                    let name = (this.monumentInfo.hasOwnProperty(monument.token)) ?
                        this.monumentInfo[monument.token].map : monument.token;
                    let comp = name.length * 5;
                    this.mapMarkerImageMeta.map.jimp.print(
                        this.font, x - comp, y - 10, name);
                }
            }
            catch (e) {
                /* Ignore */
            }
        }
    }

    /* Draw event markers: CH-47, Cargo Ship, Patrol Heli, Bradley, Crates, Explosions */
    async mapAppendEvents(apiMarkers) {
        if (this.rustplus.info === null) return;

        const eventTypes = [2, 4, 5, 6, 7, 8];
        for (let marker of apiMarkers) {
            if (!eventTypes.includes(marker.type)) continue;

            let coords = this.calculateImageXY(marker);
            let x = coords.x;
            let y = coords.y;

            if (marker.type === 5) { x -= 20; y -= 20; }

            try {
                let metaKey = this.getMarkerImageMetaByType(marker.type);
                if (!metaKey || !this.mapMarkerImageMeta[metaKey]) continue;
                let meta = this.mapMarkerImageMeta[metaKey];
                let size = meta.size;
                let icon = meta.jimp.clone();
                icon.rotate(marker.rotation);
                this.mapMarkerImageMeta.map.jimp.composite(icon, x - (size / 2), y - (size / 2));
            } catch (e) { /* Ignore */ }
        }
    }

    /* Draw team player positions with names */
    async mapAppendPlayersLayer() {
        if (this.rustplus.info === null || !this.rustplus.team) return;

        for (let player of this.rustplus.team.players) {
            if (!player.isAlive || (player.x === 0 && player.y === 0)) continue;

            let coords = this.calculateImageXY({ x: player.x, y: player.y });
            try {
                const metaKey = player.isOnline ? 'player_online' : 'player_offline';
                let meta = this.mapMarkerImageMeta[metaKey];
                let size = meta.size;
                let icon = meta.jimp.clone();
                this.mapMarkerImageMeta.map.jimp.composite(
                    icon, coords.x - (size / 2), coords.y - (size / 2));

                let name = player.name || '';
                if (name.length > 14) name = name.substring(0, 14);
                this.mapMarkerImageMeta.map.jimp.print(
                    this.font, coords.x + (size / 2) + 3, coords.y - 6, name);
            } catch (e) { /* Ignore */ }
        }
    }

    /* Draw vending machine markers */
    async mapAppendVending(apiMarkers) {
        if (this.rustplus.info === null) return;

        for (let marker of apiMarkers) {
            if (marker.type !== 3) continue;

            let coords = this.calculateImageXY(marker);
            try {
                let meta = this.mapMarkerImageMeta.shop;
                let size = meta.size;
                let icon = meta.jimp.clone();
                this.mapMarkerImageMeta.map.jimp.composite(
                    icon, coords.x - (size / 2), coords.y - (size / 2));
            } catch (e) { /* Ignore */ }
        }
    }

    /* Draw smart device positions (switches, alarms, storage monitors) */
    async mapAppendDevices() {
        if (this.rustplus.info === null) return;

        const instance = Client.client.getInstance(this.rustplus.guildId);
        if (!instance) return;
        const server = instance.serverList[this.rustplus.serverId];
        if (!server) return;

        const drawDevice = (device, metaKey, fallbackName) => {
            if (!device.x || !device.y) return;
            let coords = this.calculateImageXY({ x: device.x, y: device.y });
            try {
                let meta = this.mapMarkerImageMeta[metaKey];
                let size = meta.size;
                let icon = meta.jimp.clone();
                this.mapMarkerImageMeta.map.jimp.composite(
                    icon, coords.x - (size / 2), coords.y - (size / 2));

                let name = device.name || fallbackName;
                if (name.length > 15) name = name.substring(0, 15);
                this.mapMarkerImageMeta.map.jimp.print(
                    this.font, coords.x + (size / 2) + 2, coords.y - 6, name);
            } catch (e) { /* Ignore */ }
        };

        if (server.switches) {
            for (const [id, device] of Object.entries(server.switches)) {
                drawDevice(device, device.active ? 'device_switch_on' : 'device_switch_off', 'Switch');
            }
        }
        if (server.alarms) {
            for (const [id, device] of Object.entries(server.alarms)) {
                drawDevice(device, 'device_alarm', 'Alarm');
            }
        }
        if (server.storageMonitors) {
            for (const [id, device] of Object.entries(server.storageMonitors)) {
                drawDevice(device, 'device_storage', 'Storage');
            }
        }
    }

    /* Draw custom markers (from !marker add) */
    async mapAppendCustomMarkers() {
        if (this.rustplus.info === null) return;

        for (const [name, marker] of Object.entries(this.rustplus.markers)) {
            if (!marker.x || !marker.y) continue;

            let coords = this.calculateImageXY({ x: marker.x, y: marker.y });
            try {
                /* Draw a diamond-shaped marker */
                const size = 24;
                const icon = await this.createDiamondMarker(size, 0xFF44FFFF);
                this.mapMarkerImageMeta.map.jimp.composite(
                    icon, coords.x - (size / 2), coords.y - (size / 2));

                /* Render label in white */
                let label = name.length > 14 ? name.substring(0, 14) : name;
                const lx = coords.x + (size / 2) + 3;
                const ly = coords.y - 7;
                const whiteLabel = await this.renderWhiteText(label);
                this.mapMarkerImageMeta.map.jimp.composite(whiteLabel, lx, ly);
            } catch (e) { /* Ignore */ }
        }
    }

    /* Render text in white by printing with bitmap font then recoloring pixels */
    async renderWhiteText(text) {
        const tw = Jimp.measureText(this.font, text);
        const th = Jimp.measureTextHeight(this.font, text, tw + 10);
        return new Promise((resolve, reject) => {
            new Jimp(tw + 4, th + 4, 0x00000000, (err, img) => {
                if (err) return reject(err);
                img.print(this.font, 0, 0, text);
                img.scan(0, 0, img.bitmap.width, img.bitmap.height, function (x, y, idx) {
                    const a = this.bitmap.data[idx + 3];
                    if (a > 0) {
                        this.bitmap.data[idx] = 255;     /* R */
                        this.bitmap.data[idx + 1] = 255; /* G */
                        this.bitmap.data[idx + 2] = 255; /* B */
                    }
                });
                resolve(img);
            });
        });
    }

    async createDiamondMarker(size, hexColor) {
        return new Promise((resolve, reject) => {
            new Jimp(size, size, 0x00000000, (err, image) => {
                if (err) return reject(err);
                const half = size / 2;
                for (let px = 0; px < size; px++) {
                    for (let py = 0; py < size; py++) {
                        const dist = Math.abs(px - half + 0.5) + Math.abs(py - half + 0.5);
                        if (dist <= half - 1) {
                            image.setPixelColor(hexColor, px, py);
                        } else if (dist <= half) {
                            image.setPixelColor(0x00000099, px, py);
                        }
                    }
                }
                resolve(image);
            });
        });
    }

    async writeMap(optionsOrMarkers, monumentsArg) {
        let layers;

        /* Backward compatibility: writeMap(bool, bool) */
        if (typeof optionsOrMarkers === 'boolean' || typeof optionsOrMarkers === 'undefined') {
            const markers = optionsOrMarkers || false;
            const monuments = monumentsArg || false;
            layers = {
                monuments: monuments,
                events: markers,
                players: markers,
                devices: false,
                vending: markers,
                grid: false,
                customMarkers: false
            };
        } else {
            layers = {
                monuments: optionsOrMarkers.monuments !== false,
                events: optionsOrMarkers.events === true,
                players: optionsOrMarkers.players === true,
                devices: optionsOrMarkers.devices === true,
                vending: optionsOrMarkers.vending === true,
                grid: optionsOrMarkers.grid === true,
                customMarkers: optionsOrMarkers.customMarkers === true
            };
        }

        await this.resetImageAndMeta();

        /* Fetch API markers once if any layer needs them */
        let apiMarkers = null;
        if (layers.events || layers.vending) {
            if (this.rustplus.info !== null) {
                let mapMarkers = await this.rustplus.getMapMarkersAsync();
                if (await this.rustplus.isResponseValid(mapMarkers)) {
                    apiMarkers = mapMarkers.mapMarkers.markers;
                }
            }
        }

        /* Jimp compositing phase */
        if (layers.monuments) await this.mapAppendMonuments();
        if (apiMarkers && layers.events) await this.mapAppendEvents(apiMarkers);
        if (layers.players) await this.mapAppendPlayersLayer();
        if (apiMarkers && layers.vending) await this.mapAppendVending(apiMarkers);
        if (layers.devices) await this.mapAppendDevices();
        if (layers.customMarkers) await this.mapAppendCustomMarkers();
        if (layers.grid) this.mapAppendGrid();

        const fullPath = this.mapMarkerImageMeta.map.image.replace('clean.png', 'full.png');
        await this.mapMarkerImageMeta.map.jimp.writeAsync(fullPath);

        /* Gm phase: tracers */
        const needsGm = layers.events;
        if (needsGm) {
            try {
                if (this.rustplus.info === null) return;

                const image = Gm(fullPath);

                /* Tracer for CargoShip */
                if (layers.events) {
                    image.stroke(Constants.COLOR_CARGO_TRACER, 2);
                    for (const [id, coords] of Object.entries(this.rustplus.cargoShipTracers)) {
                        let prev = null;
                        for (const point of coords) {
                            if (prev === null) { prev = point; continue; }
                            const point1 = this.calculateImageXY(prev);
                            const point2 = this.calculateImageXY(point);
                            image.drawLine(point1.x, point1.y, point2.x, point2.y);
                            prev = point;
                        }
                    }

                    /* Tracer for Patrol Helicopter */
                    image.stroke(Constants.COLOR_PATROL_HELICOPTER_TRACER, 2);
                    for (const [id, coords] of Object.entries(this.rustplus.patrolHelicopterTracers)) {
                        let prev = null;
                        for (const point of coords) {
                            if (prev === null) { prev = point; continue; }
                            const point1 = this.calculateImageXY(prev);
                            const point2 = this.calculateImageXY(point);
                            image.drawLine(point1.x, point1.y, point2.x, point2.y);
                            prev = point;
                        }
                    }
                }

                await this.gmWriteAsync(image, fullPath);
            }
            catch (error) {
                this.rustplus.log(Client.client.intlGet(null, 'warningCap'),
                    Client.client.intlGet(null, 'couldNotAddStepTracers'));
            }
        }
    }

    getMarkerImageMetaByType(type) {
        for (const [marker, content] of Object.entries(this.mapMarkerImageMeta)) {
            if (content.type === type) {
                return marker;
            }
        }
        return null;
    }

    /* Draw grid lines and labels like the in-game Rust map */
    mapAppendGrid() {
        const mapSize = this.rustplus.info.mapSize;
        const correctedMapSize = MapUtils.getCorrectedMapSize(mapSize);
        const gridDiameter = MapUtils.gridDiameter;
        const numberOfGrids = Math.floor(correctedMapSize / gridDiameter);

        /* Conversion: game coord → pixel coord */
        const scaleX = (this.width - 2 * this.oceanMargin) / mapSize;
        const scaleY = (this.height - 2 * this.oceanMargin) / mapSize;

        const mapJimp = this.mapMarkerImageMeta.map.jimp;
        const lineColor = 0xFFFFFF30; /* Subtle white, like in-game */

        /* Helper: game coord → pixel */
        const toPixelX = (gameX) => Math.round(gameX * scaleX + this.oceanMargin);
        const toPixelY = (gameY) => Math.round(this.height - (gameY * scaleY + this.oceanMargin));

        /* Draw grid lines */
        for (let i = 0; i <= numberOfGrids; i++) {
            /* Vertical lines */
            const px = toPixelX(i * gridDiameter);
            if (px >= 0 && px < this.width) {
                for (let py = 0; py < this.height; py++) {
                    mapJimp.setPixelColor(lineColor, px, py);
                }
            }
            /* Horizontal lines */
            const py = toPixelY(i * gridDiameter);
            if (py >= 0 && py < this.height) {
                for (let px2 = 0; px2 < this.width; px2++) {
                    mapJimp.setPixelColor(lineColor, px2, py);
                }
            }
        }

        /* Labels inside each cell at top-left corner, like in-game */
        const pad = 4; /* Padding from grid line edges */
        for (let col = 0; col < numberOfGrids; col++) {
            const letter = MapUtils.numberToLetters(col + 1);
            const cellLeft = toPixelX(col * gridDiameter);

            for (let row = 0; row < numberOfGrids; row++) {
                const cellTop = toPixelY((numberOfGrids - row) * gridDiameter);
                const label = `${letter}${row}`;
                const lx = cellLeft + pad;
                const ly = cellTop + pad;

                /* Only draw if within image bounds */
                if (lx >= 0 && lx < this.width && ly >= 0 && ly < this.height) {
                    mapJimp.print(this.font, lx, ly, label);
                }
            }
        }
    }

    getMonumentsByName(monumentName) {
        let matches = [];
        for (let monument of this.monuments) {
            if (monument.token === monumentName) {
                matches.push(monument);
            }
        }
        return matches;
    }

    async cropGridCell(gridString, savePath) {
        const mapSize = this.rustplus.info.mapSize;
        const bounds = MapUtils.getGridCellBounds(gridString, mapSize);
        if (!bounds) return null;

        const scaleX = (this.width - 2 * this.oceanMargin) / mapSize;
        const scaleY = (this.height - 2 * this.oceanMargin) / mapSize;
        const gridDiameter = MapUtils.gridDiameter;

        /* Expand to 3x3 grid area around the target for context */
        const centerGameX = (bounds.gameX1 + bounds.gameX2) / 2;
        const centerGameY = (bounds.gameY1 + bounds.gameY2) / 2;
        const expandedGameX1 = centerGameX - gridDiameter * 1.5;
        const expandedGameX2 = centerGameX + gridDiameter * 1.5;
        const expandedGameY1 = centerGameY - gridDiameter * 1.5;
        const expandedGameY2 = centerGameY + gridDiameter * 1.5;

        /* Convert to pixel coordinates */
        let pxLeft = Math.round(expandedGameX1 * scaleX + this.oceanMargin);
        let pxRight = Math.round(expandedGameX2 * scaleX + this.oceanMargin);
        let pxTop = Math.round(this.height - (expandedGameY2 * scaleY + this.oceanMargin));
        let pxBottom = Math.round(this.height - (expandedGameY1 * scaleY + this.oceanMargin));

        /* Clamp to image bounds */
        pxLeft = Math.max(0, pxLeft);
        pxTop = Math.max(0, pxTop);
        pxRight = Math.min(this.width, pxRight);
        pxBottom = Math.min(this.height, pxBottom);

        const cropW = Math.max(1, pxRight - pxLeft);
        const cropH = Math.max(1, pxBottom - pxTop);

        const mapImage = await Jimp.read(this.mapMarkerImageMeta.map.image);
        mapImage.crop(pxLeft, pxTop, cropW, cropH);

        /* Scale up to 512px for crisp quality */
        const targetSize = 512;
        mapImage.resize(targetSize, targetSize, Jimp.RESIZE_BICUBIC);

        /* Calculate the center cell bounds relative to the cropped image */
        const cellPxLeft = Math.round(bounds.gameX1 * scaleX + this.oceanMargin) - pxLeft;
        const cellPxRight = Math.round(bounds.gameX2 * scaleX + this.oceanMargin) - pxLeft;
        const cellPxTop = Math.round(this.height - (bounds.gameY2 * scaleY + this.oceanMargin)) - pxTop;
        const cellPxBottom = Math.round(this.height - (bounds.gameY1 * scaleY + this.oceanMargin)) - pxTop;

        /* Scale these coords to the 512px image */
        const sx = targetSize / cropW;
        const sy = targetSize / cropH;
        const cx1 = Math.round(cellPxLeft * sx);
        const cy1 = Math.round(cellPxTop * sy);
        const cx2 = Math.round(cellPxRight * sx);
        const cy2 = Math.round(cellPxBottom * sy);

        /* Draw highlight border around the center cell (red/orange accent) */
        const highlightColor = 0xCE412BFF; /* Matches bot brand color */
        const borderWidth = 3;
        for (let b = 0; b < borderWidth; b++) {
            /* Top and bottom edges */
            for (let x = Math.max(0, cx1 - b); x < Math.min(targetSize, cx2 + b); x++) {
                if (cy1 - b >= 0) mapImage.setPixelColor(highlightColor, x, cy1 - b);
                if (cy2 + b < targetSize) mapImage.setPixelColor(highlightColor, x, cy2 + b);
            }
            /* Left and right edges */
            for (let y = Math.max(0, cy1 - b); y < Math.min(targetSize, cy2 + b); y++) {
                if (cx1 - b >= 0) mapImage.setPixelColor(highlightColor, cx1 - b, y);
                if (cx2 + b < targetSize) mapImage.setPixelColor(highlightColor, cx2 + b, y);
            }
        }

        /* Dark semi-transparent overlay on the outer area (dim non-target cells) */
        const dimColor = 0x00000066;
        mapImage.scan(0, 0, targetSize, targetSize, function (x, y, idx) {
            if (x < cx1 || x > cx2 || y < cy1 || y > cy2) {
                /* Blend dim overlay */
                const dimA = 0x66 / 255;
                this.bitmap.data[idx] = Math.round(this.bitmap.data[idx] * (1 - dimA));
                this.bitmap.data[idx + 1] = Math.round(this.bitmap.data[idx + 1] * (1 - dimA));
                this.bitmap.data[idx + 2] = Math.round(this.bitmap.data[idx + 2] * (1 - dimA));
            }
        });

        /* Draw grid label banner at top-left of the center cell */
        if (this.font) {
            const label = gridString.toUpperCase();
            const labelImage = await this.renderWhiteText(label);
            if (labelImage) {
                /* Scale up the label 2x for the 512px image */
                labelImage.resize(labelImage.bitmap.width * 2, labelImage.bitmap.height * 2,
                    Jimp.RESIZE_NEAREST_NEIGHBOR);

                const padding = 6;
                const bgW = labelImage.bitmap.width + padding * 2;
                const bgH = labelImage.bitmap.height + padding * 2;
                const bg = new Jimp(bgW, bgH, 0xCE412BDD); /* Brand color background */
                bg.composite(labelImage, padding, padding);

                /* Place inside center cell top-left */
                const labelX = Math.max(0, cx1 + 4);
                const labelY = Math.max(0, cy1 + 4);
                mapImage.composite(bg, labelX, labelY);
            }
        }

        /* Outer border */
        const borderColor = 0x333333FF;
        const w = mapImage.bitmap.width;
        const h = mapImage.bitmap.height;
        for (let b = 0; b < 2; b++) {
            for (let x = 0; x < w; x++) {
                mapImage.setPixelColor(borderColor, x, b);
                mapImage.setPixelColor(borderColor, x, h - 1 - b);
            }
            for (let y = 0; y < h; y++) {
                mapImage.setPixelColor(borderColor, b, y);
                mapImage.setPixelColor(borderColor, w - 1 - b, y);
            }
        }

        await mapImage.writeAsync(savePath);

        return savePath;
    }

    calculateImageXY(coords) {
        const x = coords.x * ((this.width - 2 * this.oceanMargin) / this.rustplus.info.mapSize) + this.oceanMargin;
        const n = this.height - 2 * this.oceanMargin;
        const y = this.height - (coords.y * (n / this.rustplus.info.mapSize) + this.oceanMargin);
        return { x: x, y: y };
    }

    async gmWriteAsync(image, path) {
        return new Promise(function (resolve, reject) {
            image.write(path, (err) => {
                if (err) {
                    reject(err);
                }
                else {
                    resolve()
                }
            })
        });
    }
}

module.exports = Map;
