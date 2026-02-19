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

const Builder = require('@discordjs/builders');
const Discord = require('discord.js');
const Path = require('path');

const Constants = require('../util/constants.js');
const DiscordButtons = require('../discordTools/discordButtons.js');
const DiscordEmbeds = require('../discordTools/discordEmbeds.js');

module.exports = {
	name: 'map',

	getData(client, guildId) {
		return new Builder.SlashCommandBuilder()
			.setName('map')
			.setDescription(client.intlGet(guildId, 'commandsMapDesc'))
			.addSubcommand(subcommand => subcommand
				.setName('all')
				.setDescription(client.intlGet(guildId, 'commandsMapAllDesc')))
			.addSubcommand(subcommand => subcommand
				.setName('clean')
				.setDescription(client.intlGet(guildId, 'commandsMapCleanDesc')))
			.addSubcommand(subcommand => subcommand
				.setName('monuments')
				.setDescription(client.intlGet(guildId, 'commandsMapMonumentsDesc')))
			.addSubcommand(subcommand => subcommand
				.setName('markers')
				.setDescription(client.intlGet(guildId, 'commandsMapMarkersDesc')));
	},

	async execute(client, interaction) {
		const instance = client.getInstance(interaction.guildId);
		const rustplus = client.rustplusInstances[interaction.guildId];
		const guildId = interaction.guildId;

		const verifyId = Math.floor(100000 + Math.random() * 900000);
		client.logInteraction(interaction, verifyId, 'slashCommand');

		if (!await client.validatePermissions(interaction)) return;
		await interaction.deferReply({ ephemeral: true });

		if (!rustplus || (rustplus && !rustplus.isOperational)) {
			const str = client.intlGet(guildId, 'notConnectedToRustServer');
			await client.interactionEditReply(interaction, DiscordEmbeds.getActionInfoEmbed(1, str));
			client.log(client.intlGet(null, 'warningCap'), str);
			return;
		}

		const subcommand = interaction.options.getSubcommand();

		if (subcommand === 'clean') {
			/* Clean map — no overlays, no buttons */
			const file = new Discord.AttachmentBuilder(
				Path.join(__dirname, '..', '..', `maps/${guildId}_map_clean.png`));

			await client.interactionEditReply(interaction, {
				embeds: [DiscordEmbeds.getEmbed({
					color: Constants.COLOR_DEFAULT,
					image: `attachment://${guildId}_map_clean.png`,
					footer: { text: instance.serverList[rustplus.serverId].title }
				})],
				files: [file],
				ephemeral: true
			});
		} else {
			/* Interactive map with layer toggle buttons */
			let state;
			switch (subcommand) {
				case 'monuments': state = '1000000'; break;
				case 'markers': state = '0110000'; break;
				case 'all':
				default: state = '1110010'; break;
			}

			const layers = {
				monuments: state[0] === '1',
				events: state[1] === '1',
				players: state[2] === '1',
				devices: state[3] === '1',
				vending: state[4] === '1',
				grid: state[5] === '1',
				customMarkers: state[6] === '1'
			};

			await rustplus.map.writeMap(layers);

			const file = new Discord.AttachmentBuilder(
				Path.join(__dirname, '..', '..', `maps/${guildId}_map_full.png`));

			await client.interactionEditReply(interaction, {
				embeds: [DiscordEmbeds.getEmbed({
					color: Constants.COLOR_DEFAULT,
					image: `attachment://${guildId}_map_full.png`,
					footer: { text: instance.serverList[rustplus.serverId].title }
				})],
				files: [file],
				components: DiscordButtons.getMapButtons(guildId, state),
				ephemeral: true
			});
		}

		client.log(client.intlGet(null, 'infoCap'), client.intlGet(null, 'slashCommandValueChange', {
			id: `${verifyId}`,
			value: `${subcommand}`
		}));
		rustplus.log(client.intlGet(guildId, 'infoCap'), client.intlGet(guildId,
			'displayingMap', { mapName: subcommand }));
	},
};