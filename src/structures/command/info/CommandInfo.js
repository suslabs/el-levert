import TextCommandInfo from "./TextCommandInfo.js";

class CommandInfo extends TextCommandInfo {
    static defaultValues = {
        ...TextCommandInfo.defaultValues,
        allowed: 0,
        ownerOnly: false,
        continueOnReply: false,
        disableTimeout: false
    };

    static dataProps = [...TextCommandInfo.dataProps, "allowed", "ownerOnly", "continueOnReply", "disableTimeout"];
}

export default CommandInfo;
