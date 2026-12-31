import {config} from "dotenv";

config();

// Intent forms are disabled; keep these imports for when the feature returns.
// import {compareAsc, format, parseISO} from "date-fns";
// import {fromZonedTime, toZonedTime} from "date-fns-tz";
// import type {ButtonInteraction} from "discord.js";
// import {ButtonStyle, ComponentType} from "discord.js";
// import {sheets} from "./google";
// import {retentionOptions} from "./types";
import type {GuildMember} from "discord.js";
import {AttachmentBuilder, Events, PermissionFlagsBits} from "discord.js";

import {discordClient, pgClient} from "./clients";
import type {EpicProfile} from "./epic";
import {bcToXboxId, EpicService, xboxIdToBC} from "./epic";
import {exclude, include, roles as roleNames} from "./roles";
import {createThrottle} from "./throttle";
import {RetentionOption} from "./types";

// Throttle bulk role/nickname updates to leave headroom for other Discord requests.
const BULK_CALLS_PER_SECOND = 25;
const bulkThrottle = createThrottle(BULK_CALLS_PER_SECOND);

async function setNicknameThrottled(member: GuildMember, nickname: string, name: string): Promise<void> {
    await bulkThrottle();
    await member.setNickname(nickname).catch(() => console.error(`Nickname change failed for ${name}`));
}

const ADMIN_IDS = [
    "105408136285818880",
    "458513869384450070",
    "256991987163463680",
    "765878889150283776",
    "165656556568838144",
];

const MLE_GUILD_ID = "172404472637685760";
const STAFF_GUILD_ID = "729343895720165377";

// Servers bb.list/bb.fix may run in (comma-separated guild IDs in .env). Defaults to just MLE.
const ROLE_SYNC_GUILD_IDS = (process.env.ROLE_SYNC_GUILDS ?? MLE_GUILD_ID)
    .split(",")
    .map(id => id.trim())
    .filter(Boolean);

// Members with a role of this exact name may run bb.list/bb.fix in the enabled servers above.
const ROLE_SYNC_ROLE_NAME = "SYNC_ROLES_BB";

discordClient
    .login(process.env.TOKEN)
    .then(() => console.log("Client logged in"))
    .catch(err => console.error(err));

// Node exits on unhandled promise rejections; log them instead so one failed Discord/Sheets/DB
// call inside an event handler can't take the whole bot offline.
process.on("unhandledRejection", e => console.error("Unhandled promise rejection", e));

discordClient.on(Events.Error, e => console.error(e));

discordClient.on(Events.ClientReady, () => {
    console.log(`Connected to ${discordClient.user?.username}`);
});

const INTENT_BUTTONS: string[] = [
    RetentionOption.RETAINABLE,
    RetentionOption.FA,
    RetentionOption.FP,
    RetentionOption.LASTRESPONSE,
];

discordClient.on(Events.InteractionCreate, async i => {
    if (!i.isButton() || !INTENT_BUTTONS.includes(i.customId)) return;
    await i.reply({content: "Intent forms are currently disabled.", ephemeral: true});
});

/* Intent form handling is temporarily disabled.
discordClient.on(Events.InteractionCreate, async i => {
    if (!i.isButton() || !INTENT_BUTTONS.includes(i.customId)) return;

    try {
        // Acknowledge immediately: Discord rejects replies sent more than 3s after the click,
        // and the Sheets/DB calls in the handler can take longer than that under load.
        await i.deferReply({ephemeral: true});
        await handleIntentButton(i);
    } catch (e) {
        console.error(`Intent button ${i.customId} failed for ${i.user.id}`, e);
        if (i.deferred)
            await i
                .editReply(
                    "Something went wrong processing your click. Use **Get Last Response** to check whether it was saved, or try again.",
                )
                .catch(() => undefined);
    }
});

async function handleIntentButton(i: ButtonInteraction): Promise<void> {
    if (i.customId === RetentionOption.LASTRESPONSE) {
        const allResponses = await sheets.spreadsheets.values.get({
            spreadsheetId: "1IqdwyiCy5YdAqkZpe_jf_P5MxGDl-DR-NaqHJZjjhtM",
            range: "RESPONSES!$A$2:$E",
        });

        const userResponses = allResponses.data.values
            ?.filter(d => d[2] === i.user.id)
            .sort((a, b) => compareAsc(parseISO(a[0]), parseISO(b[0])));

        const lastResponse = userResponses ? userResponses[userResponses.length - 1] : undefined;

        if (lastResponse) {
            await i.editReply({
                content: `Your latest recorded response was submitted on ${format(
                    toZonedTime(parseISO(lastResponse[0]), "America/New_York"),
                    "MMMM do, u 'at' h:mmaaa 'ET",
                )} as \`${retentionOptions[lastResponse[4]]}\`.`,
            });
        } else {
            await i.editReply({
                content: "Received no response.",
            });
        }
        return;
    }

    if (compareAsc(new Date(), fromZonedTime("2023-08-14T00:00:00.000", "America/New_York")) > 0) {
        await i.editReply({
            content: "The intent form is closed and responses can no longer be submitted.",
        });
        return;
    }

    const player = await pgClient.oneOrNone<{
        id: number;
        mleid: number;
        name: string;
        discord_id: string;
        team_name: string;
    }>(`SELECT p.id, p.mleid, p.name, p.discord_id, p.team_name FROM mledb.player p WHERE p.discord_id=$1`, [
        i.user.id,
    ]);

    if (!player) {
        await i.editReply({
            content: "You are not a player in MLE.",
        });
        return;
    }

    if (player.team_name === "FP") {
        await i.editReply({
            content: "Former players cannot submit an intent form.",
        });
        return;
    }

    await sheets.spreadsheets.values.append({
        spreadsheetId: "1IqdwyiCy5YdAqkZpe_jf_P5MxGDl-DR-NaqHJZjjhtM",
        range: "RESPONSES",
        valueInputOption: "RAW",
        requestBody: {
            values: [[new Date().toISOString(), player.mleid, player.discord_id, player.name, i.customId]],
        },
    });

    await i.editReply({
        content: `Successfully recorded your response of \`${retentionOptions[i.customId]}\` on ${format(
            toZonedTime(new Date(), "America/New_York"),
            "MMMM do, u 'at' h:mmaaa 'ET",
        )}`,
    });

    console.log(
        `${player.name} submitted response ${retentionOptions[i.customId]} on ${format(
            toZonedTime(new Date(), "America/New_York"),
            "MMMM do, u 'at' h:mmaaa 'ET",
        )}`,
    );

    try {
        const mle = await discordClient.guilds.fetch("172404472637685760");
        const member = await mle.members.fetch(i.user.id);

        if (member.roles.cache.has("1134276194678878228")) {
            await member.roles.remove("1134276194678878228");
        }
    } catch (e) {
        console.error(e);
    }
}
*/

discordClient.on(Events.MessageCreate, async m => {
    if (m.author.bot || m.channel.isDMBased()) return;

    // Ungated health check - no DB/permission gate, confirms the bot is receiving and responding to messages.
    if (m.content === "bb.ping") {
        await m.reply("pong");
        return;
    }

    // Ungated command list - no DB/permission gate, so any user can see what's available.
    if (m.content === "bb.help") {
        await m.reply({
            embeds: [
                {
                    color: 0xeec707,
                    title: "MLEBB Commands",
                    description: [
                        '`bb.ping` - health check, replies "pong". No permissions required.',
                        "`bb.help` - shows this list. No permissions required.",
                        "`bb.list` - reports role/nickname changes that would be made, without applying them. `SYNC_ROLES_BB` role, Manage Roles, or admin/leadership required.",
                        "`bb.fix` - same as `bb.list`, but actually applies the role/nickname changes. `SYNC_ROLES_BB` role, Manage Roles, or admin/leadership required.",
                        "`bb.lookup <tracker or ballchasing URL>` - resolves a player's linked platform accounts. Admin/leadership role required.",
                    ].join("\n"),
                },
            ],
        });
        return;
    }

    const isAdmin = ADMIN_IDS.includes(m.author.id);
    const isStaffLeader = m.guild?.id === STAFF_GUILD_ID && m.member?.roles.cache.has("880757580622884864");
    const isRoleSyncCommand = m.content === "bb.fix" || m.content === "bb.list";
    // In an enabled server, bb.list/bb.fix are open to holders of the sync role and to members who can
    // already manage roles. Matching the role by name is safe: creating or assigning it takes Manage Roles.
    const canRoleSyncHere =
        isRoleSyncCommand &&
        ROLE_SYNC_GUILD_IDS.includes(m.guild!.id) &&
        !!m.member &&
        (m.member.permissions.has(PermissionFlagsBits.ManageRoles) ||
            m.member.roles.cache.some(r => r.name === ROLE_SYNC_ROLE_NAME));

    if (isAdmin || isStaffLeader || canRoleSyncHere) {
        if (isRoleSyncCommand) {
            // The staff server manages the main MLE server; anywhere else, operate on the server the command was sent in.
            const server =
                m.guild!.id === STAFF_GUILD_ID ? await discordClient.guilds.fetch(MLE_GUILD_ID) : m.guild!;
            if (!ROLE_SYNC_GUILD_IDS.includes(server.id)) {
                await m.reply(
                    `bb.list/bb.fix isn't enabled for this server. Add \`${server.id}\` to ROLE_SYNC_GUILDS in .env.`,
                );
                return;
            }
            await server.members.fetch();
            await server.roles.fetch();
            console.log(`Target server: ${server.name} (${server.id})`);

            await m.react("<a:loading:827379552392577024>");

            const doFix = m.content === "bb.fix";
            console.log(`Fixing: ${doFix}`);

            let totalAdds = 0;
            let totalRemoves = 0;

            const outputLines: string[] = [];
            const record = (msg: string) => {
                console.log(msg);
                outputLines.push(msg);
            };

            record(`Server: ${server.name} (${server.id})`);
            const missingRoles = Object.values(roleNames).filter(r => !server.roles.cache.some(sr => sr.name === r));
            if (missingRoles.length) record(`Roles missing from this server (skipped): ${missingRoles.join(", ")}\n`);

            const players = await pgClient.manyOrNone<{
                id: number;
                name: string;
                team_name: string;
                discord_id: string;
                league: string;
                callsign: string;
                isFM: boolean;
                isGM: boolean;
                isAGM: boolean;
                isPR: boolean;
                isCaptain: boolean;
            }>(`
            SELECT p.id,
                p.name,
                p.team_name,
                p.discord_id,
                p.league,
                t.callsign,
                EXISTS(SELECT * FROM mledb.team t WHERE t.franchise_manager_id = p.id)     AS "isFM",
                EXISTS(SELECT * FROM mledb.team t WHERE t.general_manager_id = p.id)       AS "isGM",
                EXISTS(SELECT *
                    FROM mledb.team t
                    WHERE t.doubles_assistant_general_manager_id = p.id
                        OR t.standard_assistant_general_manager_id = p.id)               AS "isAGM",
                EXISTS(SELECT * FROM mledb.team t WHERE t.pr_support_id = p.id)            AS "isPR",
                EXISTS(SELECT * FROM mledb.team_to_captain ttc WHERE ttc.player_id = p.id) AS "isCaptain"
            FROM mledb.player p
                INNER JOIN mledb.team t ON p.team_name = t.name
        `);

            for (const member of server.members.cache.values()) {
                try {
                    if (member.user.bot || ["718781325883998209", "660842332844982283"].includes(member.id)) continue;

                    const db = players.find(r => r.discord_id === member.id);
                    const roles = Array.from(member.roles.cache.values()).map(r => r.name);
                    const shouldHave: string[] = [];

                    if (db) {
                        shouldHave.push("RL");

                        if (db.team_name === "FP") shouldHave.push("FP");
                        else {
                            shouldHave.push(db.team_name, db.league);
                            if (db.isFM) shouldHave.push("FM");
                            if (db.isGM) shouldHave.push("GM");
                            if (db.isAGM) shouldHave.push("AGM");
                            if (db.isPR) shouldHave.push("PR");
                            if (db.isCaptain) shouldHave.push("CAPTAIN");
                        }

                        if (db.team_name !== "FP") {
                            if (
                                !roles.includes("Leadership") &&
                                !roles.includes("Board") &&
                                !roles.includes("Director")
                            ) {
                                const match = member.displayName.match(
                                    // eslint-disable-next-line no-misleading-character-class
                                    /(^\w+\s\|\s[\w\s.\-_!+'?^:/\][;()<>,|óñ†™]+)(\s[❤️🖤💙🤎💚🧡💜🤍💛]*)?$/u,
                                );
                                if (!member.nickname) {
                                    record(`\`${member.displayName}\` should be \`${db.callsign} | ${db.name}`);
                                    if (doFix)
                                        await setNicknameThrottled(member, `${db.callsign} | ${db.name}`, db.name);
                                } else if (match) {
                                    const [, nickname, hearts] = match;

                                    if (nickname !== `${db.callsign} | ${db.name}`) {
                                        record(
                                            `\`${member.nickname}\` should be \`${db.callsign} | ${db.name}${
                                                hearts ? hearts : ""
                                            }\``,
                                        );
                                        if (doFix)
                                            await setNicknameThrottled(
                                                member,
                                                `${db.callsign} | ${db.name}${hearts ? hearts : ""}`,
                                                db.name,
                                            );
                                    }
                                } else {
                                    const sMatch = member.displayName.match(
                                        // eslint-disable-next-line no-misleading-character-class
                                        /^([\w\s.\-_!+'?^:/\][;()<>,|óñ†™]+)(\s[❤️🖤💙🤎💚🧡💜🤍💛]*)?$/u,
                                    );
                                    if (sMatch) {
                                        const [, nickname, hearts] = sMatch;

                                        if (nickname !== `${db.callsign} | ${db.name}`) {
                                            record(
                                                `\`${member.nickname}\` should be \`${db.callsign} | ${db.name}${
                                                    hearts ? hearts : ""
                                                }\``,
                                            );
                                            if (doFix)
                                                await setNicknameThrottled(
                                                    member,
                                                    `${db.callsign} | ${db.name}${hearts ? hearts : ""}`,
                                                    db.name,
                                                );
                                        }
                                    } else {
                                        console.error(`Failed to match with ${db.name} (${member.displayName}) 2`);
                                    }
                                }
                            }
                        } else {
                            const match = member.displayName.match(
                                // eslint-disable-next-line no-misleading-character-class
                                /^([\w\s.\-_!+'?^:/\][;()<>,|óñ†™]+)(\s[❤️🖤💙🤎💚🧡💜🤍💛]*)?$/u,
                            );
                            if (match) {
                                const [, nickname, hearts] = match;

                                if (nickname !== db.name) {
                                    record(
                                        `\`${member.displayName}\` (${nickname}) should be \`${db.name}${
                                            hearts ? hearts : ""
                                        }\``,
                                    );
                                    if (doFix)
                                        await setNicknameThrottled(
                                            member,
                                            `${db.name}${hearts ? hearts : ""}`,
                                            db.name,
                                        );
                                }
                            } else {
                                console.error(`Failed to match with ${db.name} (${member.displayName}) 3`);
                            }
                        }
                    } else {
                        // if (member.nickname) console.log(`${member.displayName} should be ${member.user.username}`);
                        shouldHave.push("CM");
                    }

                    const have = include(shouldHave);
                    const nothave = exclude(shouldHave).filter(r => roles.includes(r));

                    // Skip roles this server doesn't have, otherwise roles.add() fails for the whole member.
                    const toAdd = have.filter(r => !roles.includes(r) && server.roles.cache.some(sr => sr.name === r));
                    const toRemove = nothave;

                    if (!toAdd.length && !toRemove.length) continue;

                    totalAdds += toAdd.length;
                    totalRemoves += toRemove.length;

                    let line = `${db?.name ?? member.displayName} (${member.id})`;
                    if (toAdd.length) line += `\t||\tADD: ${toAdd.join(", ")}`;
                    if (toRemove.length) line += `\t||\tREMOVE: ${toRemove.join(", ")}`;
                    record(line);

                    if (doFix) {
                        if (toAdd.length) {
                            const toAddRoles = toAdd.map(r => server.roles.cache.find(sr => sr.name === r)!);
                            await bulkThrottle();
                            await member.roles.add(toAddRoles);
                        }

                        if (toRemove.length) {
                            const toRemoveRoles = toRemove.map(r => server.roles.cache.find(sr => sr.name === r)!);
                            await bulkThrottle();
                            await member.roles.remove(toRemoveRoles);
                        }
                    }
                } catch (err) {
                    console.error(err);
                }
            }
            record(`\nTotal roles to add: ${totalAdds}`);
            record(`Total roles to remove: ${totalRemoves}`);

            const attachment = new AttachmentBuilder(
                Buffer.from(outputLines.length ? outputLines.join("\n") : "No changes needed.", "utf-8"),
                {name: `${doFix ? "bb-fix" : "bb-list"}-${Date.now()}.txt`},
            );

            await m.reply({
                content: `${
                    doFix ? "Applied" : "Would apply"
                } ${totalAdds} role add(s) and ${totalRemoves} role remove(s). Full diff attached.`,
                files: [attachment],
            });

            await m.react("✅");
        } else if (m.content.startsWith("bb.lookup")) {
            const [, trackerOrBCUrl] = m.content.split("bb.lookup ");
            const trackerMatch = trackerOrBCUrl.match(
                /https:\/\/rocketleague\.tracker\.network\/rocket-league\/profile\/(\w+)\/([^/?]+).*/,
            );
            const bcMatch = trackerOrBCUrl.match(/https:\/\/ballchasing\.com\/player\/(.+)\/([^/?]+)/);

            if (!trackerMatch && !bcMatch) {
                await m.reply("Invalid tracker");
                return;
            }

            if (trackerMatch) {
                const [, platform, platformId] = trackerMatch;
                let epicProfile: EpicProfile | null;

                if (platform === "epic") {
                    epicProfile = await EpicService.getProfile({displayName: decodeURI(platformId)});
                } else if (platform === "steam") {
                    epicProfile = await EpicService.getProfile({
                        identityProviderId: "steam",
                        externalAccountId: platformId,
                    });
                } else {
                    await m.reply("Cannot lookup tracker for this platform");
                    return;
                }

                if (!epicProfile) {
                    await m.reply("Could not find epic profile from tracker");
                    return;
                }

                await m.reply(
                    `${epicProfile.displayName} (${epicProfile.accountId})${
                        epicProfile.linkedAccounts.length
                            ? `\n${epicProfile.linkedAccounts
                                  .map(
                                      p =>
                                          `${p.identityProviderId}: ${p.displayName ?? "No Display Name"} (${
                                              p.identityProviderId === "xbl"
                                                  ? `bc: ${xboxIdToBC(p.accountId)} | id: ${p.accountId}`
                                                  : p.accountId
                                          })`,
                                  )
                                  .join("\n")}`
                            : ""
                    }`,
                );
            } else if (bcMatch) {
                const [, platform, platformId] = bcMatch;
                let epicProfile: EpicProfile | null;

                if (platform === "epic") {
                    epicProfile = await EpicService.getProfile({accountId: platformId});
                } else if (platform === "steam") {
                    epicProfile = await EpicService.getProfile({
                        identityProviderId: "steam",
                        externalAccountId: platformId,
                    });
                } else if (platform === "xbox") {
                    epicProfile = await EpicService.getProfile({
                        identityProviderId: "xbl",
                        externalAccountId: bcToXboxId(platformId),
                    });
                } else {
                    await m.reply("Cannot lookup tracker for this platform");
                    return;
                }

                if (!epicProfile) {
                    await m.reply("Could not find epic profile from tracker");
                    return;
                }

                await m.reply(
                    `${epicProfile.displayName} (${epicProfile.accountId})${
                        epicProfile.linkedAccounts.length
                            ? `\n${epicProfile.linkedAccounts
                                  .map(
                                      p =>
                                          `${p.identityProviderId}: ${p.displayName ?? "No Display Name"} (${
                                              p.identityProviderId === "xbl"
                                                  ? `bc: ${xboxIdToBC(p.accountId)} | id: ${p.accountId}`
                                                  : p.accountId
                                          })`,
                                  )
                                  .join("\n")}`
                            : ""
                    }`,
                );
            }
        } /* Intent form commands are temporarily disabled.
        else if (m.content.startsWith("bb.if")) {
            if (!ADMIN_IDS.includes(m.author.id)) return;

            // const dbRes = await pg.query<{id: number; mleid: number; name: string; discord_id: string}>(
            //     // Hyper, Hoos, TyTy, Olivia, Lack, DK
            //     //`SELECT p.id, p.mleid, p.name, p.discord_id FROM mledb.player p WHERE p.discord_id IN ('105408136285818880', '423850557334093827', '112746307877117952', '222809044103069696', '256991987163463680', '231963249350934528')`,
            //     `SELECT p.id, p.mleid, p.name, p.discord_id FROM mledb.player p WHERE p.discord_id IN ('105408136285818880')`,
            // );

            const players = await pgClient.manyOrNone<{
                id: number;
                mleid: number;
                name: string;
                discord_id: string;
                team_name: string;
            }>(
                `SELECT p.id, p.mleid, p.name, p.discord_id, p.team_name FROM mledb.player p WHERE p.team_name != 'FP' AND p.league != 'UNKNOWN' AND p.discord_id IS NOT NULL AND p.discord_id != ''`,
            );

            console.log(`Sending Intent Form to ${players.length} players`);

            for (const row of players) {
                try {
                    if (!discordClient.users.cache.has(row.discord_id)) await bulkThrottle();
                    const user = await discordClient.users.fetch(row.discord_id);

                    if (user.dmChannel?.lastMessage?.author.id === "1108218757853233273") continue;

                    // Open the DM channel separately so each API call gets its own throttle slot.
                    if (!user.dmChannel) {
                        await bulkThrottle();
                        await user.createDM();
                    }
                    await bulkThrottle();
                    await user
                        .send({
                            embeds: [
                                {
                                    color: 0xeec707,
                                    title: "MLE Season 16 Intent Form",
                                    description: [
                                        "By responding to this message, you will declare your official intent for Season 16.",
                                        "You may change your intent by clicking an option below until the deadline.",
                                        "",
                                        "Not submitting an intent form is equivalent to selecting **Former Player**. You will be moved to Former Player if you do not respond.",
                                        "",
                                        "**Retention Eligible** - I would like to be retained by my franchise.",
                                        "This will allow your franchise to retain you for Season 16. This does not guarantee that you are retained. If you select this option and you are not retained, you will become a Free Agent and you will be eligible for the draft. If you are franchise staff and want to continue to be franchise staff, you must be retention eligible even if you intend to be non-playing staff.",
                                        "",
                                        "**Release to FA** - I would like to enter Free Agency for Season 16.",
                                        "Whether you are currently on a roster, or currently a Free Agent, you will become a Free Agent for Season 16. You will be eligible for the draft.",
                                        "",
                                        "**Former Player** - I would not like to play in Season 16.",
                                        "You will become a Former Player, exiting the Free Agent pool, but remaining in the community. You may later apply for Free Agency if you change your mind, but you may receive Restricted Free Agent status.",
                                        "",
                                        "You have until **08/14/23** to submit your intent.",
                                    ].join("\n"),
                                },
                            ],
                            components: [
                                {
                                    type: ComponentType.ActionRow,
                                    components: [
                                        {
                                            type: ComponentType.Button,
                                            customId: RetentionOption.RETAINABLE,
                                            style: ButtonStyle.Success,
                                            label: "Retention Eligible",
                                        },
                                        {
                                            type: ComponentType.Button,
                                            customId: RetentionOption.FA,
                                            style: ButtonStyle.Primary,
                                            label: "Release to FA",
                                        },
                                        {
                                            type: ComponentType.Button,
                                            customId: RetentionOption.FP,
                                            style: ButtonStyle.Danger,
                                            label: "Former Player",
                                        },
                                        {
                                            type: ComponentType.Button,
                                            customId: RetentionOption.LASTRESPONSE,
                                            style: ButtonStyle.Secondary,
                                            label: "Get Last Response",
                                        },
                                    ],
                                },
                            ],
                        })
                        .catch(e => console.error(`Error when sending intent form to ${user.username}`, e));
                } catch (e) {
                    console.error(e);
                }
            }
        } else if (m.content === "bb.nif") {
            if (!ADMIN_IDS.includes(m.author.id)) return;

            try {
                const channel = await discordClient.channels.fetch("652687231974375426");
                if (!channel || !channel.isSendable()) return;

                await channel.send({
                    embeds: [
                        {
                            color: 0xeec707,
                            title: "MLE Season 16 Intent Form",
                            description: [
                                "By responding to this message, you will declare your official intent for Season 16.",
                                "You may change your intent by clicking an option below until the deadline.",
                                "",
                                "Not submitting an intent form is equivalent to selecting **Former Player**. You will be moved to Former Player if you do not respond.",
                                "",
                                "**Retention Eligible** - I would like to be retained by my franchise.",
                                "This will allow your franchise to retain you for Season 16. This does not guarantee that you are retained. If you select this option and you are not retained, you will become a Free Agent and you will be eligible for the draft. If you are franchise staff and want to continue to be franchise staff, you must be retention eligible even if you intend to be non-playing staff.",
                                "",
                                "**Release to FA** - I would like to enter Free Agency for Season 16.",
                                "Whether you are currently on a roster, or currently a Free Agent, you will become a Free Agent for Season 16. You will be eligible for the draft.",
                                "",
                                "**Former Player** - I would not like to play in Season 16.",
                                "You will become a Former Player, exiting the Free Agent pool, but remaining in the community. You may later apply for Free Agency if you change your mind, but you may receive Restricted Free Agent status.",
                                "",
                                "You have until **08/14/23** to submit your intent.",
                            ].join("\n"),
                        },
                    ],
                    components: [
                        {
                            type: ComponentType.ActionRow,
                            components: [
                                {
                                    type: ComponentType.Button,
                                    customId: RetentionOption.RETAINABLE,
                                    style: ButtonStyle.Success,
                                    label: "Retention Eligible",
                                },
                                {
                                    type: ComponentType.Button,
                                    customId: RetentionOption.FA,
                                    style: ButtonStyle.Primary,
                                    label: "Release to FA",
                                },
                                {
                                    type: ComponentType.Button,
                                    customId: RetentionOption.FP,
                                    style: ButtonStyle.Danger,
                                    label: "Former Player",
                                },
                                {
                                    type: ComponentType.Button,
                                    customId: RetentionOption.LASTRESPONSE,
                                    style: ButtonStyle.Secondary,
                                    label: "Get Last Response",
                                },
                            ],
                        },
                    ],
                });
            } catch {
                await m.reply("Failed to send intent form");
            }
        }
        */
    }
});
