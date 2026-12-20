use std::collections::BTreeMap;

use serde::Serialize;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ReauthenticationState {
    ReauthenticationRequired,
    WritingReplacement,
    Connected,
}

#[derive(Default)]
pub struct FakeSecureStore {
    values: BTreeMap<String, Vec<u8>>,
    fail_next_write: bool,
}

impl FakeSecureStore {
    pub fn fail_next_write(&mut self) {
        self.fail_next_write = true;
    }

    fn put(&mut self, reference: &str, value: &[u8]) -> Result<(), CredentialError> {
        if self.fail_next_write {
            self.fail_next_write = false;
            return Err(CredentialError::StoreUnavailable);
        }
        self.values.insert(reference.to_owned(), value.to_vec());
        Ok(())
    }

    fn remove(&mut self, reference: &str) {
        self.values.remove(reference);
    }

    pub fn is_empty(&self) -> bool {
        self.values.is_empty()
    }

    pub fn contains(&self, reference: &str) -> bool {
        self.values.contains_key(reference)
    }
}

#[derive(Debug, Eq, PartialEq)]
pub enum CredentialError {
    InvalidReference,
    EmptyCredential,
    StoreUnavailable,
}

pub struct CredentialTransition {
    legacy_reference: String,
    legacy_ciphertext: Vec<u8>,
    replacement_reference: Option<String>,
    state: ReauthenticationState,
}

impl CredentialTransition {
    pub fn discover(reference: &str, opaque_ciphertext: &[u8]) -> Result<Self, CredentialError> {
        if reference.is_empty() || reference.len() > 128 || !reference.is_ascii() {
            return Err(CredentialError::InvalidReference);
        }
        Ok(Self {
            legacy_reference: reference.to_owned(),
            legacy_ciphertext: opaque_ciphertext.to_vec(),
            replacement_reference: None,
            state: ReauthenticationState::ReauthenticationRequired,
        })
    }

    pub fn state(&self) -> ReauthenticationState {
        self.state
    }

    pub fn reconnect(
        &mut self,
        store: &mut FakeSecureStore,
        replacement_reference: &str,
        credential: &[u8],
    ) -> Result<(), CredentialError> {
        if replacement_reference.is_empty()
            || replacement_reference.len() > 128
            || !replacement_reference.is_ascii()
        {
            return Err(CredentialError::InvalidReference);
        }
        if credential.is_empty() || credential.len() > 16 * 1024 {
            return Err(CredentialError::EmptyCredential);
        }
        self.state = ReauthenticationState::WritingReplacement;
        if let Err(error) = store.put(replacement_reference, credential) {
            self.state = ReauthenticationState::ReauthenticationRequired;
            return Err(error);
        }
        self.replacement_reference = Some(replacement_reference.to_owned());
        self.state = ReauthenticationState::Connected;
        Ok(())
    }

    pub fn rollback(&mut self, store: &mut FakeSecureStore) {
        if let Some(reference) = self.replacement_reference.take() {
            store.remove(&reference);
        }
        self.state = ReauthenticationState::ReauthenticationRequired;
    }

    pub fn restore_connected(
        &mut self,
        store: &FakeSecureStore,
        replacement_reference: &str,
    ) -> Result<(), CredentialError> {
        if replacement_reference.is_empty()
            || replacement_reference.len() > 128
            || !replacement_reference.is_ascii()
        {
            return Err(CredentialError::InvalidReference);
        }
        if !store.contains(replacement_reference) {
            return Err(CredentialError::StoreUnavailable);
        }
        self.replacement_reference = Some(replacement_reference.to_owned());
        self.state = ReauthenticationState::Connected;
        Ok(())
    }

    pub fn legacy_unchanged(&self, reference: &str, ciphertext: &[u8]) -> bool {
        self.legacy_reference == reference && self.legacy_ciphertext == ciphertext
    }
}
