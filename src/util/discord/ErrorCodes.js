import { DiscordjsErrorCodes, RESTJSONErrorCodes } from "discord.js";

import { transientNetworkCodes } from "../misc/NetworkErrors.js";

const ErrorCodes = Object.freeze({
    channelInaccessible: [RESTJSONErrorCodes.UnknownChannel, RESTJSONErrorCodes.MissingAccess],
    guildInaccessible: [RESTJSONErrorCodes.UnknownGuild, RESTJSONErrorCodes.MissingAccess],
    messageInaccessible: [RESTJSONErrorCodes.UnknownMessage, RESTJSONErrorCodes.MissingAccess],
    userInaccessible: [RESTJSONErrorCodes.UnknownUser, RESTJSONErrorCodes.MissingAccess],
    webhookInaccessible: [RESTJSONErrorCodes.UnknownWebhook, RESTJSONErrorCodes.InvalidWebhookToken],

    unknownChannel: [RESTJSONErrorCodes.UnknownChannel],
    unknownGuild: [RESTJSONErrorCodes.UnknownGuild],
    unknownMember: [RESTJSONErrorCodes.UnknownMember],
    unknownMessage: [RESTJSONErrorCodes.UnknownMessage],
    unknownUser: [RESTJSONErrorCodes.UnknownUser],
    lookupUnavailable: [
        RESTJSONErrorCodes.MissingAccess,
        RESTJSONErrorCodes.MissingPermissions,
        DiscordjsErrorCodes.GuildMembersTimeout,
        ...transientNetworkCodes
    ],
    unknownWebhook: [RESTJSONErrorCodes.UnknownWebhook],

    missingAccess: [RESTJSONErrorCodes.MissingAccess],
    invalidWebhookToken: [RESTJSONErrorCodes.InvalidWebhookToken],
    invalidFormBody: [RESTJSONErrorCodes.InvalidFormBodyOrContentType],

    emptyMessage: [RESTJSONErrorCodes.CannotSendAnEmptyMessage],
    cannotSendToUser: [
        RESTJSONErrorCodes.CannotSendMessagesToThisUser,
        RESTJSONErrorCodes.CannotSendMessagesToThisUserDueToHavingNoMutualGuilds
    ],
    nonTextChannel: [RESTJSONErrorCodes.CannotSendMessagesInNonTextChannel],
    searchIndexNotReady: [RESTJSONErrorCodes.IndexNotYetAvailable]
});

function isErrorCode(category, code) {
    code = code?.code ?? code;
    return ErrorCodes[category]?.includes(code) ?? false;
}

export { ErrorCodes, isErrorCode };
