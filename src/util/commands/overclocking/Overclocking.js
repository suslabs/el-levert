import { OverclockingValues, modeValues, tiers, tierByName } from "../../../structures/OverclockingValues.js";

import OverclockingModes from "./OverclockingModes.js";

import Table from "../../../structures/text/table/Table.js";

import Util from "../../Util.js";
import TypeTester from "../../TypeTester.js";
import ObjectUtil from "../../ObjectUtil.js";
import FunctionUtil from "../../misc/FunctionUtil.js";

import OCError from "../../../errors/OCError.js";

class Overclocking {
    static defaultValues = Object.freeze({
        mode: OverclockingModes.standard,
        eu: null,
        duration: null,
        chance: 0,
        chanceBonus: 0,
        recipeHeat: null,
        coilHeat: null,
        parallel: 1,
        amperage: 1,
        hasParallel: false,
        tape: false,
        subtick: false,
        extra: false,
        rf: false,
        tick: false,
        rates: false,
        text: false,
        voltage: null,
        count: 1,
        timeMultiplier: OverclockingValues.identity,
        euMultiplier: OverclockingValues.identity,
        inputAmount: null,
        outputAmount: null,
        auto: false
    });

    static ceNote =
        "Applicable for GTCE,\ntiers adjusted for actual machine tier,\nUse a 4A CEF and a MAX energy hatch for MAX";
    static nfuNote = "Applicable for NFu,\ntiers adjusted for actual machine tier";

    static get tierCount() {
        return tiers.length;
    }

    static get maxTier() {
        return tiers.length - 1;
    }

    static from(data, nullable = false) {
        if (nullable && data === null) {
            return null;
        }

        return data instanceof this ? data : new this(data);
    }

    static getTier(voltage) {
        return tiers[voltage] ?? null;
    }

    static getTierName(voltage) {
        return this.getTier(voltage)?.name ?? null;
    }

    static getTierEu(voltage) {
        return this.getTier(voltage)?.eu_threshold ?? NaN;
    }

    static getVoltageTier(euCost, isCe = false) {
        if (!Number.isFinite(euCost) || euCost <= 0 || euCost > this.getTierEu(this.maxTier)) {
            return null;
        }

        const baseTier = Math.max(
                0,
                Math.floor(Math.log(euCost / OverclockingValues.baseEu) / Math.log(OverclockingValues.euMultiplier))
            ),
            tier = tiers[baseTier].eu_threshold < euCost ? baseTier + 1 : baseTier;

        return !isCe && tier === 0 ? 1 : tier;
    }

    static resolveVoltage(input) {
        if (typeof input === "number") {
            return input >= 0 && input < this.tierCount ? Math.floor(input) : null;
        } else if (typeof input !== "string" || Util.empty(input)) {
            return null;
        }

        const parsedNum = Util.parseInt(input);

        if (!Number.isNaN(parsedNum) && parsedNum >= 0 && parsedNum < this.tierCount) {
            return parsedNum;
        }

        const tier = tierByName[input.toLowerCase()];
        return typeof tier === "number" ? tier : null;
    }

    static isValidMode(mode) {
        return typeof mode === "string" && OverclockingModes.has(mode.toLowerCase());
    }

    static parseDuration(input) {
        if (typeof input === "number") {
            return Math.floor(input);
        } else if (typeof input !== "string" || Util.empty(input)) {
            return NaN;
        }

        input = input.trim();

        if (input.endsWith("t")) {
            return Util.parseInt(input.slice(0, -1));
        }

        if (input.endsWith("s")) {
            input = input.slice(0, -1);
        }

        const secs = Number.parseFloat(input);
        return Number.isNaN(secs) ? NaN : Math.floor(secs * OverclockingValues.ticksPerSecond);
    }

    static formatDuration(time) {
        return time < OverclockingValues.ticksPerSecond
            ? time + "t"
            : Util.formatNumber(time / OverclockingValues.ticksPerSecond, 2) + "s";
    }

    static formatRates(ratesSec) {
        if (ratesSec < OverclockingValues.lowRateThreshold) {
            return Util.formatNumber(ratesSec * Util.durationSeconds.hour, 2) + "/h";
        } else if (ratesSec < OverclockingValues.minuteRateThreshold) {
            return Util.formatNumber(ratesSec * Util.durationSeconds.minute, 2) + "/min";
        }

        return Util.formatNumber(ratesSec, 2) + "/s";
    }

    static calculateRates(time, amount = 1, parallel = 1) {
        const p = parallel ?? OverclockingValues.identity,
            rate = (1 / (time / OverclockingValues.ticksPerSecond)) * amount * p;

        return this.formatRates(rate);
    }

    constructor(options) {
        options = ObjectUtil.guaranteeObject(options);

        const config = FunctionUtil.applyOr(options.toObject, options, null, options);

        ObjectUtil.setValuesWithDefaults(this, config, this.constructor.defaultValues);

        this._init();
    }

    get isCe() {
        switch (this.mode) {
            case OverclockingModes.ce:
            case OverclockingModes.macerator:
                return true;
            default:
                return false;
        }
    }

    get notes() {
        const notes = [this.isCe ? Overclocking.ceNote : Overclocking.nfuNote];

        if (this.hasParallel) {
            notes.push(
                `For parallelization, it is assumed that you are running ${this.amperage}A of the specified tier.\nManually specify the amperage if it differs.`
            );
        }

        return notes.join("\n\n");
    }

    toObject() {
        return {
            mode: this.mode,
            eu: this.eu,
            duration: this.duration,
            chance: this.chance,
            chanceBonus: this.chanceBonus,
            recipeHeat: this.recipeHeat,
            coilHeat: this.coilHeat,
            parallel: this.parallel,
            amperage: this.amperage,
            hasParallel: this.hasParallel,
            tape: this.tape,
            subtick: this.subtick,
            extra: this.extra,
            rf: this.rf,
            tick: this.tick,
            rates: this.rates,
            text: this.text,
            voltage: this.voltage,
            count: this.count,
            timeMultiplier: this.timeMultiplier,
            euMultiplier: this.euMultiplier,
            inputAmount: this.inputAmount,
            outputAmount: this.outputAmount,
            auto: this.auto
        };
    }

    generateTable() {
        const hasInput = this.rates && this.inputAmount != null;

        const fields = [
            ["EU/t", row => Util.formatNumber(row.eu, 3) + " EU/t"],
            ["Time", row => (this.tick ? row.time + "t" : this.constructor.formatDuration(row.time))]
        ];

        if (this.hasChance) {
            fields.push(["Chance", row => Util.round(row.chance, 3) + "%"]);
        }

        if (this.hasParallel) {
            fields.push(["Parallel", row => row.parallel + "x"]);
        }

        if (hasInput) {
            fields.push(["Input", row => row.inputRates]);
        }

        if (this.rates) {
            fields.push([hasInput ? "Output" : "Rates", row => row.rates]);
        }

        fields.push(["Voltage", row => row.tierName]);

        const headings = fields.map(([name]) => name),
            rows = this.outputs.map(row => fields.map(([, format]) => format(row)));

        return new Table(rows, {
            header: [headings],
            style: "square",
            horizontalRules: "none",
            verticalRules: "inner",
            sectionRules: true
        });
    }

    _calcEbfDiscount(heat, recipeHeat) {
        const diff = Math.max(0, heat - recipeHeat),
            count = Math.floor(diff / OverclockingValues.discountHeat);

        return Math.pow(OverclockingValues.discountPercent, count);
    }

    _formatRow(voltage, eu, time, chance, parallel) {
        const tierName =
                this.isCe && voltage === OverclockingValues.standardVoltageLimit
                    ? this.constructor.getTierName(this.constructor.maxTier)
                    : this.constructor.getTierName(voltage),
            totalEu = eu * this.count;

        const row = {
            tier: voltage,
            tierName,
            eu: totalEu,
            time,
            timeSeconds: time / OverclockingValues.ticksPerSecond,
            chance,
            chanceBonus: this.chanceBonus,
            parallel,
            rates: null,
            inputRates: null
        };

        if (this.rates) {
            const outAmount = (this.outputAmount ?? OverclockingValues.identity) * this.count;
            row.rates = this.constructor.calculateRates(time, outAmount, parallel);

            if (this.inputAmount != null) {
                const inAmount = this.inputAmount * this.count;
                row.inputRates = this.constructor.calculateRates(time, inAmount, parallel);
            }
        }

        return row;
    }

    _getParallelBase(voltage) {
        let baseEu = this.eu,
            parallel = null;

        if (this.hasParallel) {
            const maxParallel = Math.floor((this.amperage * this.constructor.getTierEu(voltage)) / this.eu);
            parallel = Math.max(1, Math.min(this.parallel, maxParallel));
            baseEu = this.eu * parallel;
        }

        return { baseEu, parallel };
    }

    _applyMultipliers(eu, time) {
        if (this.tape) {
            time = Math.floor(time * OverclockingValues.tapeTimeMultiplier);
        }

        if (this.timeMultiplier !== OverclockingValues.identity) {
            time = Math.floor(time * this.timeMultiplier);
        }

        if (this.euMultiplier !== OverclockingValues.identity) {
            eu = Math.floor(eu * this.euMultiplier);
        }

        return { eu, time };
    }

    _calculateStandardTier(voltage) {
        const base = this._getParallelBase(voltage),
            baseEu = base.baseEu,
            voltageTier = this.constructor.getVoltageTier(baseEu, this.isCe),
            ocTiers = Math.max(0, voltage - voltageTier),
            mode = modeValues[this.mode];

        let parallel = base.parallel,
            effectiveEu = baseEu,
            effectiveTime = this.duration,
            chance = null;

        if (this.isCe) {
            const ocDiv =
                    baseEu <= OverclockingValues.baseEu * OverclockingValues.ceSmallEuMultiplier
                        ? OverclockingValues.standardTimeMultiplier
                        : mode.timeMultiplier,
                overclockCount = Math.min(Math.floor(Math.log(effectiveTime) / Math.log(ocDiv)), ocTiers),
                doublingCount = ocTiers + (voltage >= OverclockingValues.ceVoltageTier ? mode.chanceOffset : 0);

            effectiveTime = Math.max(1, Math.ceil(effectiveTime / Math.pow(ocDiv, overclockCount)));
            effectiveEu = Math.floor(baseEu * Math.pow(OverclockingValues.euMultiplier, overclockCount));

            if (this.chance > 0 || this.chanceBonus > 0) {
                chance = Util.clamp(this.chance * Math.pow(OverclockingValues.chanceMultiplier, doublingCount), 0, 100);
            }
        } else {
            const ocRatio = mode.timeMultiplier,
                effectiveOc = Math.min(ocTiers, Math.floor(Math.log(effectiveTime) / Math.log(ocRatio)));

            effectiveEu = Math.floor(
                baseEu * Math.pow(OverclockingValues.euMultiplier, this.hasParallel ? ocTiers : effectiveOc)
            );

            effectiveTime = Math.max(1, Math.floor(this.duration / Math.pow(ocRatio, ocTiers)));

            if (this.subtick && ocTiers > effectiveOc) {
                parallel = (parallel ?? OverclockingValues.identity) * Math.pow(ocRatio, ocTiers - effectiveOc);
            }

            if (this.chance > 0 || this.chanceBonus > 0) {
                chance = Util.clamp(this.chance + this.chanceBonus * ocTiers, 0, 100);
            }
        }

        const adjusted = this._applyMultipliers(effectiveEu, effectiveTime);

        return this._formatRow(voltage, Math.max(1, adjusted.eu), Math.max(1, adjusted.time), chance, parallel);
    }

    _calculateEbfTier(voltage) {
        const base = this._getParallelBase(voltage),
            initialDiscount = this._calcEbfDiscount(this.coilHeat, this.recipeHeat),
            initialTier = this.constructor.getVoltageTier(base.baseEu * initialDiscount),
            voltageEu = this.constructor.getTierEu(voltage),
            recipeVoltage = this.constructor.getVoltageTier(voltageEu * this.amperage - 1),
            ocTiers = Math.max(0, recipeVoltage - initialTier),
            effectiveHeat =
                this.coilHeat + (recipeVoltage - OverclockingValues.ceVoltageTier) * OverclockingValues.heatIncrease,
            perfectOverclocks = Math.floor(Math.max(0, effectiveHeat - this.recipeHeat) / OverclockingValues.baseHeat),
            effectiveDiscount = this._calcEbfDiscount(effectiveHeat, this.recipeHeat),
            effectiveEu = base.baseEu * effectiveDiscount * Math.pow(OverclockingValues.euMultiplier, ocTiers),
            effectiveTime =
                this.duration /
                Math.pow(OverclockingValues.perfectTimeMultiplier, Math.min(ocTiers, perfectOverclocks)) /
                Math.pow(OverclockingValues.standardTimeMultiplier, Math.max(0, ocTiers - perfectOverclocks)),
            adjusted = this._applyMultipliers(effectiveEu, effectiveTime);

        return this._formatRow(
            voltage,
            Math.max(1, Math.floor(adjusted.eu)),
            Math.max(1, Math.floor(adjusted.time)),
            null,
            base.parallel
        );
    }

    _calculateTier(voltage) {
        switch (this.mode) {
            case OverclockingModes.ebf:
                return this._calculateEbfTier(voltage);
            default:
                return this._calculateStandardTier(voltage);
        }
    }

    _calculateOutputs() {
        if (this.targetTier !== null) {
            return [this._calculateTier(this.targetTier)];
        }

        const maxTier = this.extra ? this.constructor.maxTier : OverclockingValues.standardVoltageLimit,
            outputs = [];

        for (let i = this.baseTier; i <= maxTier; i++) {
            outputs.push(this._calculateTier(i));
        }

        return outputs;
    }

    _requirePositive(field, label, options) {
        options = ObjectUtil.guaranteeObject(options);

        const includeMode = options.includeMode ?? false,
            optional = options.optional ?? false;

        const value = this[field];

        if (optional && value == null) {
            return;
        }

        if (typeof value !== "number" || Number.isNaN(value) || value <= 0) {
            throw new OCError(`${label} must be positive`, {
                reason: "invalid_value",
                field,
                value,
                ...(includeMode ? { mode: this.mode } : {})
            });
        }
    }

    _requirePercent(field, label) {
        const value = this[field];

        if (typeof value !== "number" || Number.isNaN(value) || value < 0 || value > 100) {
            throw new OCError(`${label} must be between 0 and 100`, {
                reason: "invalid_value",
                field,
                value,
                mode: this.mode
            });
        }
    }

    _validate() {
        this.mode = TypeTester.normalizeEnum(this.mode, OverclockingModes, "recipe mode", OCError);

        if (this.eu == null) {
            throw new OCError("EU cost is required", {
                reason: "missing_args",
                field: "eu"
            });
        }

        if (typeof this.eu === "string") {
            this.eu = Number.parseFloat(this.eu);
        }

        if (this.rf) {
            this.eu = Math.floor(this.eu / OverclockingValues.rfEuMultiplier);
        }

        this._requirePositive("eu", "EU cost", { includeMode: true });

        if (this.duration == null) {
            throw new OCError("Recipe duration is required", {
                reason: "missing_args",
                field: "duration"
            });
        }

        if (typeof this.duration === "string") {
            this.duration = this.constructor.parseDuration(this.duration);
        }

        this._requirePositive("duration", "Recipe duration", { includeMode: true });
        this._requirePercent("chance", "Recipe chance");
        this._requirePercent("chanceBonus", "Recipe chance bonus");
        this._requirePositive("parallel", "Recipe parallel", { includeMode: true });
        this._requirePositive("amperage", "Recipe amperage", { includeMode: true });

        if (this.mode === OverclockingModes.ebf) {
            if (this.recipeHeat == null || this.coilHeat == null) {
                throw new OCError("Both recipe temperature and coil temperature must be provided", {
                    reason: "missing_heat",
                    recipeHeat: this.recipeHeat,
                    coilHeat: this.coilHeat
                });
            }

            this._requirePositive("recipeHeat", "Recipe temperature", { includeMode: true });
            this._requirePositive("coilHeat", "Coil temperature", { includeMode: true });
        }

        if (this.isCe && this.extra) {
            throw new OCError(
                "Nomifactory CE does not have UEV+ Voltage, voltages in Nomifactory caps to MAX (sames as UHV)",
                {
                    reason: "ce_no_uev"
                }
            );
        }

        if (typeof this.voltage === "string") {
            this.voltage = this.voltage.trim();

            if (Util.empty(this.voltage)) {
                this.voltage = null;
            }
        }

        if (this.voltage != null) {
            this.targetTier = this.constructor.resolveVoltage(this.voltage);

            if (this.targetTier === null) {
                throw new OCError(`${this.voltage} is not a valid voltage`, {
                    reason: "invalid_voltage",
                    voltage: this.voltage
                });
            }
        } else {
            this.targetTier = null;
        }

        this._requirePositive("count", "Machine count");
        this._requirePositive("timeMultiplier", "Time multiplier");
        this._requirePositive("euMultiplier", "EU multiplier");
        this._requirePositive("inputAmount", "Input rate multiplier", { optional: true });
        this._requirePositive("outputAmount", "Output rate multiplier", { optional: true });
    }

    _init() {
        this._validate();

        let baseEuForTier = this.eu;

        switch (this.mode) {
            case OverclockingModes.ebf:
                baseEuForTier *= this._calcEbfDiscount(this.coilHeat, this.recipeHeat);
                break;
            default:
                break;
        }

        this.baseTier = this.constructor.getVoltageTier(baseEuForTier, this.isCe);

        if (this.baseTier === null) {
            throw new OCError("No voltage tier matches the input EU", {
                reason: "no_voltage_match",
                eu: this.eu
            });
        }

        this.outputs = this._calculateOutputs();

        if (Util.empty(this.outputs)) {
            throw new OCError("No voltage tier can calculate this recipe", {
                reason: "no_output",
                eu: this.eu
            });
        }

        this.hasChance = this.outputs.some(row => row.chance != null && row.chance > 0);
    }
}

export default Overclocking;
