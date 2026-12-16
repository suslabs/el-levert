import VMFunction from "../../structures/vm/VMFunction.js";

import Util from "../Util.js";
import Codegen from "./Codegen.js";
import TypeTester from "../TypeTester.js";
import ObjectUtil from "../ObjectUtil.js";

function objDeclaration(objName) {
    if (Util.empty(objName)) {
        return "";
    }

    const decl = Codegen.assignment(objName, "{}");
    return Codegen.if(Codegen.isUndefined(objName), decl);
}

function classDeclaration(_class, global) {
    const className = TypeTester.className(_class),
        classCode = _class.toString().trim();

    if (global) {
        const decl = Codegen.assignment(className, classCode);
        return Codegen.if(Codegen.isUndefined(className), decl);
    }

    return classCode;
}

function hostCallBlock(call, wrapperName) {
    const resDecl = Codegen.declaration("res", "", false),
        tryBody = Codegen.assignment("res", call);

    const errMsg = `err?.message ?? ${Codegen.call("String", "err", false)}`,
        errDecl = Codegen.declaration("outErr", Codegen.instantiate("Error", errMsg, false), true),
        captureCall = Codegen.call("Error.captureStackTrace", ["outErr", wrapperName]),
        captureGuard = Codegen.if('typeof Error.captureStackTrace === "function"', captureCall),
        catchBody = [errDecl, captureGuard, Codegen.throw(null, "outErr")].join("\n\n");

    return `${resDecl}\n\n${Codegen.tryCatch(tryBody, catchBody)}`;
}

function resultBody(call, ret, errName, wrapTry = false, wrapperName = "") {
    let body;

    if (wrapTry) {
        body = hostCallBlock(call, wrapperName);
    } else if (ret) {
        return Codegen.return(call);
    } else {
        body = Codegen.declaration("res", call, true);
    }

    if (ret) {
        return `${body}\n\n${Codegen.return("res")}`;
    }

    if (!Util.empty(errName)) {
        body += "\n\n" + Codegen.throw(errName, "res");
    }

    return body;
}

function refFuncBody(type, ret, errName, wrapperName) {
    const callOptionsText = Codegen.object(VMFunction.callOptions),
        call = Codegen.call(Codegen.access(["$0", type]), ["undefined", "args", callOptionsText]);

    return resultBody(call, ret, errName, true, wrapperName);
}

function resolveMemberName(objName, funcName) {
    return Util.empty(objName) ? funcName : Codegen.access([objName, funcName]);
}

function refFuncDeclaration(objName, funcName, ret, errName, type) {
    const name = resolveMemberName(objName, funcName);

    const wrapperName = Codegen.isIdentifier(funcName) ? funcName : "__vmFn",
        body = refFuncBody(type, ret, errName, wrapperName),
        decl = Codegen.function(wrapperName, "...args", body);

    return Codegen.assignment(name, decl);
}

function stringFuncBody(name, ret, errName) {
    const call = Codegen.call(name, ["...args"]);
    return resultBody(call, ret, errName);
}

function stringFuncDeclaration(objName, funcName, ret, errName, func) {
    const name = resolveMemberName(objName, funcName);

    const funcBody = func.toString(),
        funcDecl = funcBody.startsWith("function") ? funcBody : Codegen.declaration(func.name, funcBody, true);

    const wrapperBody = stringFuncBody(func.name, ret, errName),
        wrapperDecl = Codegen.function(null, "...args", wrapperBody, {
            arrow: true
        });

    return [funcDecl, Codegen.assignment(name, wrapperDecl)].join("\n\n");
}

function getRegisterCode(options, funcOptions, errorOptions) {
    options = ObjectUtil.guaranteeObject(options);
    funcOptions = ObjectUtil.guaranteeObject(funcOptions);
    errorOptions = ObjectUtil.guaranteeObject(errorOptions);

    const { objName, funcName, type } = options;

    const stringFunc = funcOptions.stringFunc ?? false,
        func = funcOptions.func;

    const errClass = errorOptions.class,
        useError = typeof errClass !== "undefined";

    const errName = useError ? TypeTester.className(errClass) : "",
        errAccessible = errorOptions.accessible ?? false;

    const commonArgs = [objName, funcName, !useError, errName];

    let objDeclCode = objDeclaration(objName),
        funcDeclCode = "";

    if (useError) {
        const errDecl = classDeclaration(errClass, errAccessible);

        if (errAccessible) {
            if (!Util.empty(objDeclCode)) {
                objDeclCode += "\n\n";
            }

            objDeclCode += errDecl;
        } else {
            funcDeclCode = errDecl + "\n\n";
        }
    }

    funcDeclCode += stringFunc ? stringFuncDeclaration(...commonArgs, func) : refFuncDeclaration(...commonArgs, type);
    return Codegen.closure(`${objDeclCode}\n\n${funcDeclCode}`);
}

export default getRegisterCode;
