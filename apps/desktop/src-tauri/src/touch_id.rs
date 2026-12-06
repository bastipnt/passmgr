//! The macOS side of `biometric_keychain`: data protection keychain items with
//! `kSecAccessControlBiometryCurrentSet`, and LocalAuthentication for whether Touch ID can be used.

use core_foundation::base::{CFType, TCFType};
use core_foundation::string::{CFString, CFStringRef};
use objc2::msg_send;
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject};
use security_framework::access_control::{ProtectionMode, SecAccessControl};
use security_framework::passwords::{
    delete_generic_password_options, generic_password, set_generic_password_options,
    AccessControlOptions, PasswordOptions,
};

use crate::biometric_keychain::{Stored, TouchIdStore};

const SERVICE: &str = "com.bastipnt.passmgr.desktop.touch-id";
/// macOS shows it as "passmgr is trying to <PROMPT>."
const PROMPT: &str = "unlock your vault";
const LABEL: &str = "passmgr Touch ID unlock";
// OSStatus codes (SecBase.h).
const ERR_SEC_ITEM_NOT_FOUND: i32 = -25300;
const ERR_SEC_MISSING_ENTITLEMENT: i32 = -34018;
/// `LAPolicyDeviceOwnerAuthenticationWithBiometrics`: Touch ID only, no password fallback.
const LA_POLICY_BIOMETRICS: isize = 1;

#[link(name = "LocalAuthentication", kind = "framework")]
extern "C" {}

#[link(name = "Security", kind = "framework")]
extern "C" {
    static kSecUseOperationPrompt: CFStringRef;
    static kSecUseAuthenticationUI: CFStringRef;
    static kSecUseAuthenticationUISkip: CFStringRef;
}

pub struct TouchId;

fn item(profile_id: &str) -> PasswordOptions {
    let mut options = PasswordOptions::new_generic_password(SERVICE, profile_id);
    options.use_protected_keychain();
    options
}

fn with_query(mut options: PasswordOptions, key: CFStringRef, value: CFType) -> PasswordOptions {
    // `PasswordOptions` has no setter for the prompt or the UI keys; the field is the only way in.
    #[allow(deprecated)]
    options
        .query
        .push((unsafe { CFString::wrap_under_get_rule(key) }, value));
    options
}

fn touch_id_usable() -> bool {
    let Some(class) = AnyClass::get(c"LAContext") else {
        return false;
    };
    let context: Option<Retained<AnyObject>> = unsafe { msg_send![class, new] };
    let Some(context) = context else {
        return false;
    };
    unsafe {
        msg_send![&*context, canEvaluatePolicy: LA_POLICY_BIOMETRICS, error: std::ptr::null_mut::<*mut AnyObject>()]
    }
}

/// Only an app signed with an application identifier its provisioning profile allows may use the data
/// protection keychain (apps/desktop/CLAUDE.md, Touch ID). Never prompts.
fn keychain_allowed() -> bool {
    let skip = unsafe { CFString::wrap_under_get_rule(kSecUseAuthenticationUISkip) }.into_CFType();
    let probe = with_query(item("probe"), unsafe { kSecUseAuthenticationUI }, skip);
    match generic_password(probe) {
        Ok(_) => true,
        Err(e) => e.code() != ERR_SEC_MISSING_ENTITLEMENT,
    }
}

impl TouchIdStore for TouchId {
    fn available(&self) -> bool {
        touch_id_usable() && keychain_allowed()
    }

    fn write(&self, profile_id: &str, secret: &[u8]) -> Result<(), String> {
        let access = SecAccessControl::create_with_protection(
            Some(ProtectionMode::AccessibleWhenPasscodeSetThisDeviceOnly),
            AccessControlOptions::BIOMETRY_CURRENT_SET.bits(),
        )
        .map_err(|e| e.to_string())?;
        let mut options = item(profile_id);
        options.set_access_control(access);
        options.set_label(LABEL);
        set_generic_password_options(secret, options).map_err(|e| e.to_string())
    }

    fn read(&self, profile_id: &str) -> Result<Stored, String> {
        let prompt = CFString::new(PROMPT).into_CFType();
        let options = with_query(item(profile_id), unsafe { kSecUseOperationPrompt }, prompt);
        match generic_password(options) {
            Ok(secret) => Ok(Stored::Secret(secret)),
            Err(e) if e.code() == ERR_SEC_ITEM_NOT_FOUND => Ok(Stored::Gone),
            Err(e) => Err(e.to_string()),
        }
    }

    fn delete(&self, profile_id: &str) -> Result<(), String> {
        match delete_generic_password_options(item(profile_id)) {
            Ok(()) => Ok(()),
            Err(e) if e.code() == ERR_SEC_ITEM_NOT_FOUND => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}
