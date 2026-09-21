/*************************************************************************
 * ADOBE SYSTEMS INCORPORATED
 *  Copyright 2013 Adobe Systems Incorporated
 *  All Rights Reserved.
 *
 * NOTICE:  Adobe permits you to use, modify, and distribute this file in accordance with the
 * terms of the Adobe license agreement accompanying it.  If you have received this file from a
 * source other than Adobe, then your use, modification, or distribution of it requires the prior
 * written permission of Adobe.
 **************************************************************************/

/**
 * CSInterface - v11.2.0
 * Simplified CSInterface for SubtitlePilot plugin
 */

/** CSInterface SystemPath values */
var SystemPath = {
  USER_DATA: "userData",
  COMMON_FILES: "commonFiles",
  MY_DOCUMENTS: "myDocuments",
  APPLICATION: "application",
  EXTENSION: "extension",
  HOST_APPLICATION: "hostApplication",
};

/**
 * @class CSInterface
 * This is the entry point to the CEP extensibility infrastructure.
 */
function CSInterface() {}

/**
 * Retrieves information about the host environment in which the extension is currently running.
 * @return {HostEnvironment} An object containing Host Environment data.
 */
CSInterface.prototype.getHostEnvironment = function () {
  if (window.__adobe_cep__) {
    var hostEnvStr = window.__adobe_cep__.getHostEnvironment();
    return JSON.parse(hostEnvStr);
  }
  return null;
};

/**
 * Retrieves a path in the host system.
 * @param {string} pathType The path type. See SystemPath for valid values.
 * @return {string} The specified path, or empty string if not available.
 */
CSInterface.prototype.getSystemPath = function (pathType) {
  if (window.__adobe_cep__) {
    var path = window.__adobe_cep__.getSystemPath(pathType);
    return path;
  }
  return "";
};

/**
 * Evaluates a JavaScript script, which can use the JavaScript DOM
 * of the host application.
 *
 * @param {string} script The JavaScript script.
 * @param {function} callback Optional. The callback function to receive the result.
 */
CSInterface.prototype.evalScript = function (script, callback) {
  if (window.__adobe_cep__) {
    if (callback === null || callback === undefined) {
      callback = function () {};
    }
    window.__adobe_cep__.evalScript(script, callback);
  } else {
    console.log("[Debug Mode] evalScript:", script);
    if (callback) callback("");
  }
};

/**
 * Registers an event listener.
 * @param {string} type The event type.
 * @param {function} listener The callback function.
 * @param {object} obj Optional, the object containing the listener.
 */
CSInterface.prototype.addEventListener = function (type, listener, obj) {
  if (window.__adobe_cep__) {
    window.__adobe_cep__.addEventListener(type, listener, obj);
  }
};

/**
 * Removes an event listener.
 * @param {string} type The event type.
 * @param {function} listener The callback function.
 * @param {object} obj Optional, the object containing the listener.
 */
CSInterface.prototype.removeEventListener = function (type, listener, obj) {
  if (window.__adobe_cep__) {
    window.__adobe_cep__.removeEventListener(type, listener, obj);
  }
};

/**
 * Dispatches a standard cyclic event.
 * @param {CSEvent} event The cyclic event object.
 */
CSInterface.prototype.dispatchEvent = function (event) {
  if (window.__adobe_cep__) {
    if (typeof event.data === "object") {
      event.data = JSON.stringify(event.data);
    }
    window.__adobe_cep__.dispatchEvent(event);
  }
};

/**
 * Closes this extension.
 */
CSInterface.prototype.closeExtension = function () {
  if (window.__adobe_cep__) {
    window.__adobe_cep__.closeExtension();
  }
};

/**
 * Opens a URL in the default browser.
 * @param {string} url The URL to be opened.
 */
CSInterface.prototype.openURLInDefaultBrowser = function (url) {
  if (window.__adobe_cep__ && window.__adobe_cep__.openURLInDefaultBrowser) {
    window.__adobe_cep__.openURLInDefaultBrowser(url);
  } else {
    window.open(url, "_blank");
  }
};

/**
 * Requests openning new extension.
 * @param {string} extensionId The extension id.
 * @param {string} params Additional parameters.
 */
CSInterface.prototype.requestOpenExtension = function (extensionId, params) {
  if (window.__adobe_cep__) {
    window.__adobe_cep__.requestOpenExtension(extensionId, params);
  }
};

/**
 * Get the extension root folder path
 * @return {string} Extension folder path
 */
CSInterface.prototype.getExtensionPath = function () {
  return this.getSystemPath(SystemPath.EXTENSION);
};

/**
 * Provides access to the cep api object
 * @return {object} cep api object or null
 */
CSInterface.prototype.getCEP = function () {
  if (window.__adobe_cep__) {
    return cep;
  }
  return null;
};

// Export for environments that need it
if (typeof module !== "undefined" && module.exports) {
  module.exports = CSInterface;
}
