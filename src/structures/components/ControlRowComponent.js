import { ActionRowBuilder } from "discord.js";

import ReplyComponent from "./ReplyComponent.js";
import ButtonComponent from "./ButtonComponent.js";

import Util from "../../util/Util.js";

import HandlerError from "../../errors/HandlerError.js";

class ControlRowComponent extends ReplyComponent {
    static maxRows = 5;
    static maxButtons = 5;

    constructor(buttons) {
        super();

        if (!Array.isArray(buttons) || Util.empty(buttons) || buttons.length > ControlRowComponent.maxButtons) {
            throw new HandlerError("Invalid number of buttons in a control row");
        } else if (!buttons.every(button => button instanceof ButtonComponent)) {
            throw new HandlerError("A button row must contain buttons");
        }

        this.buttons = buttons;
    }

    render() {
        const row = new ActionRowBuilder().addComponents(this.buttons.map(button => button.render()));
        return { components: [row] };
    }
}

export default ControlRowComponent;
