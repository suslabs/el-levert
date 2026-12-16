import { ButtonBuilder, ButtonStyle } from "discord.js";

import ObjectUtil from "../../util/ObjectUtil.js";

import HandlerError from "../../errors/HandlerError.js";

class ButtonComponent {
    constructor(options) {
        options = ObjectUtil.guaranteeObject(options);

        const { id, url, label, emoji } = options;

        if ((id == null) === (url == null)) {
            throw new HandlerError("A button requires an action ID or a URL");
        }

        this.id = id;
        this.url = url;

        this.label = label;
        this.emoji = emoji;

        const defaultStyle = url == null ? ButtonStyle.Secondary : ButtonStyle.Link;
        this.style = options.style ?? defaultStyle;

        this.disabled = options.disabled ?? false;
    }

    render() {
        const button = new ButtonBuilder().setStyle(this.style).setDisabled(this.disabled);

        if (this.url != null) {
            button.setURL(this.url);
        } else {
            button.setCustomId(this.id);
        }

        if (this.emoji != null) {
            button.setEmoji(this.emoji);
        }

        if (this.label != null) {
            button.setLabel(this.label);
        }

        return button;
    }
}

export default ButtonComponent;
