// Standard feedback for generated levels. Every wrong card carries a misconception
// code, so the same mistake reads the same way in every level an instructor creates.
// Messages explain why a card is wrong; none names the correct card or destination.

export const MISCONCEPTIONS = {
  wrongValue: ({ line, name, shown }) => `Work out line ${line} using the values in memory right now. ${name} does not end up as ${shown}.`,
  staleValue: ({ line, name, shown }) => `${shown} is what ${name} held before line ${line}. Work out what this line stores.`,
  wrongIndex: ({ line, shown }) => `${shown} is a different element. Work out the index line ${line} uses from the values in memory.`,
  wrongArgument: ({ line }) => `Those are not the values passed on line ${line}. Read each argument from memory as it is right now.`,
  wrongFunction: ({ line, other }) => `Line ${line} does not call ${other}(). Check the function name.`,
  callerStays: ({ caller }) => `${caller}() stays on the stack while the function it called is running. Its frame ends only when ${caller}() itself returns.`,
  keepFrame: ({ line, name }) => `Line ${line} ends ${name}(). Its frame does not outlive the return.`,
  returnDoesNotDelete: ({ pointer }) => `Returning does not run delete. ${pointer} is removed with its frame, but what it points to stays on the heap until something deletes it.`,
  deleteNotHeap: ({ other }) => `delete frees heap memory through a pointer. ${other} is a local variable, and it ends with its scope.`,
  arrayVsValue: () => 'Square brackets allocate an array. Parentheses create one object with that value.',
  valueVsArray: () => 'Parentheses create one object with that value. Square brackets allocate an array of that many elements.',
  pointerStoresAddress: ({ name }) => `${name} is a pointer. It stores an address, not the value at that address.`,
  localVsNew: () => 'A local object lives in its function’s frame. Only new creates an object on the heap.',
  newVsLocal: () => 'This line creates a local object in the running function’s frame. Nothing here uses new.',
  uninitializedNotZero: () => 'Without an initializer the new object has no known value. It is not automatically 0.',
  wrongType: () => 'Check the type this line allocates.',
  wrongTarget: ({ line, name }) => `Line ${line} does not make ${name} point there. Check which object this line takes the address of.`,
  wrongAddress: ({ name }) => `That is not the address ${name} stores after this line. Select objects in memory to compare their locations.`,
  stalePointer: ({ line, name }) => `That is where ${name} pointed before line ${line}. This line changes it.`,
  notNull: ({ line, name }) => `Line ${line} gives ${name} a real target. nullptr means it has none.`,
  nullDoesNotFree: () => 'Setting a pointer to nullptr changes only the pointer. It does not free the allocation.',
  doubleDelete: ({ name }) => `What ${name} pointed to is already freed. This line only changes the pointer, and deleting again would be an error.`,
  deleteVsNull: () => 'delete frees the allocation. This line only changes the address the pointer stores.',
  writeThroughPointer: ({ name }) => `*${name} writes to the object ${name} points to. This line changes ${name} itself.`,
  writeToPointerItself: ({ name }) => `Writing to ${name} would change the address it stores. *${name} changes the object it points to.`,
  arrayDeleteMismatch: () => 'delete[] is only for memory allocated with new[]. This allocation is a single object.',
  valueDeleteMismatch: () => 'Memory allocated with new[] must be freed with delete[]. Plain delete is for a single object.',
  wrongPointer: ({ other }) => `${other} does not store this allocation’s address. Compare the pointer named on the line with each allocation’s location.`,
  writeDoesNotFree: () => 'Writing a value leaves the allocation in place. Only delete frees it.',
  referenceIsNotCopy: ({ name }) => `A reference creates no new object, so ${name} has no value of its own. It is another name for an existing one.`,
  referenceIsNotPointer: ({ name }) => `${name} is a reference. It stores no address you can see or change; it is another name for an object.`,
  wrongReferent: ({ line, name }) => `Line ${line} does not bind ${name} to that object. Check the initializer.`,
  scopeDoesNotDelete: () => 'A local variable ends with its block automatically. delete only frees heap memory through a pointer.',
  scopeEnds: ({ line, name }) => `${name} was declared inside the block that closes at line ${line}, so it cannot outlive it.`,
  wrongScopeVariable: ({ other }) => `${other} was not declared in the block that is ending, so it stays in scope.`,
  arrayElements: ({ line }) => `Those are not the elements line ${line} initializes. Read the initializer in order.`,
  arrayIsNotOneValue: ({ name }) => `${name} is an array, so it holds several contiguous elements, not one value.`
};

export const message = (code, facts) => MISCONCEPTIONS[code](facts);

// Destination feedback describes the kind of place the move belongs, not the place itself.
export const TARGET_ERRORS = {
  call: 'A function call adds a new frame to the stack.',
  'return': 'Returning removes the frame of the function that is finishing.',
  declare: 'A new local variable belongs in the frame of the function that is running.',
  write: 'This changes an object that already exists. Drop the piece on that object.',
  allocate: 'new creates an object in dynamic storage, not in a function’s frame.',
  'delete': 'delete frees the heap allocation the pointer stores the address of.',
  alias: 'A reference creates no object. Drop it on the existing object it names.',
  scope: 'Only the variable declared in the ending block goes away.'
};
